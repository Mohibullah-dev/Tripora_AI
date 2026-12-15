import asyncio
import json
import logging
import os
import re
from collections.abc import Awaitable, Callable
from datetime import timedelta
from threading import Lock
from typing import Any

import requests

from groq_models import get_active_groq_models, invalidate_active_groq_models


logger = logging.getLogger(__name__)
_CLIENT_LOCK = Lock()
_CLIENT: Any | None = None
_TOOL_MANIFEST: list[dict[str, Any]] = []
_TOOL_MANIFEST_LOCK = Lock()
_REQUEST_TIMEOUT_SECONDS = 20
_TOOL_TIMEOUT_SECONDS = 10
_GROQ_ATTEMPT_TIMEOUT_SECONDS = 5
_MAX_GROQ_TOOL_ROUNDS = 3
_MAX_GROQ_TOOL_CALLS = 6
_MAX_TOOL_RESULT_LENGTH = 30_000

_TOOL_ARGUMENT_ALIASES = {
    "city": ("city", "city_name", "network", "town"),
    "query": ("query", "search_query", "search_term", "search", "place_name", "location"),
    "from": (
        "from", "from_place", "from_place_id", "from_location_id", "from_stop_id",
        "origin", "origin_id", "origin_place", "origin_place_id", "origin_stop_id",
        "start_place_id", "start_stop_id",
    ),
    "to": (
        "to", "to_place", "to_place_id", "to_location_id", "to_stop_id",
        "destination", "destination_id", "destination_place", "destination_place_id",
        "destination_stop_id", "end_place_id", "end_stop_id",
    ),
    "place": ("place", "place_id", "stop", "stop_id", "location_id"),
    "route": ("route", "route_id", "line", "line_id"),
}


class PakBusUnavailable(RuntimeError):
    pass


def _groq_tool_completion(
    api_key: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> dict[str, Any]:
    models = list(dict.fromkeys(get_active_groq_models(api_key)))
    if not models:
        raise RuntimeError("Groq returned no active chat models for PakBus tool-calling.")
    attempted: set[str] = set()
    last_error: Exception | None = None
    refreshed = False

    while len(attempted) < 10:
        model = next((candidate for candidate in models if candidate not in attempted), None)
        if model is None:
            break
        attempted.add(model)
        try:
            response = requests.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model,
                    "messages": messages,
                    "tools": tools,
                    "tool_choice": "auto",
                    "temperature": 0,
                    "max_tokens": 1200,
                },
                timeout=(3, 5),
            )
            status_code = response.status_code
            if status_code == 404 and not refreshed:
                invalidate_active_groq_models(api_key)
                refreshed_models = get_active_groq_models(api_key)
                models.extend(model for model in refreshed_models if model not in models)
                refreshed = True
                continue
            if status_code == 429 or status_code >= 500:
                last_error = requests.HTTPError(
                    f"Groq tool call returned HTTP {status_code}.",
                    response=response,
                )
                continue
            if status_code == 400:
                last_error = requests.HTTPError(
                    f"Groq rejected model {model} with HTTP 400.",
                    response=response,
                )
                continue
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict) or not isinstance(payload.get("choices"), list):
                raise TypeError("Groq returned an invalid tool-call response.")
            return payload
        except requests.RequestException as exc:
            last_error = exc
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            if status_code == 404 and not refreshed:
                invalidate_active_groq_models(api_key)
                try:
                    refreshed_models = get_active_groq_models(api_key)
                    models.extend(model for model in refreshed_models if model not in models)
                except Exception:
                    raise exc
                refreshed = True
                continue
            if status_code in {401, 403}:
                raise

    raise RuntimeError("Groq tool-calling failed across the active model list.") from last_error


def _tool_input_schema(tool: Any) -> dict[str, Any]:
    args_schema = getattr(tool, "args_schema", None)
    if isinstance(args_schema, dict):
        return args_schema
    if args_schema is not None and hasattr(args_schema, "model_json_schema"):
        schema = args_schema.model_json_schema()
        return schema if isinstance(schema, dict) else {}
    if args_schema is not None and hasattr(args_schema, "schema"):
        schema = args_schema.schema()
        return schema if isinstance(schema, dict) else {}
    return {}


def _adapt_tool_arguments(tool: Any, arguments: dict[str, Any]) -> dict[str, Any]:
    properties = _tool_input_schema(tool).get("properties")
    if not isinstance(properties, dict) or not properties:
        return arguments

    property_names = {str(name).casefold(): name for name in properties}
    adapted: dict[str, Any] = {}
    for canonical, value in arguments.items():
        aliases = _TOOL_ARGUMENT_ALIASES.get(canonical, (canonical,))
        target = next(
            (property_names[name.casefold()] for name in aliases if name.casefold() in property_names),
            None,
        )
        if target is not None:
            adapted[target] = value
    return adapted


def _normalise_tool_result(raw: Any) -> Any:
    if isinstance(raw, tuple):
        return _normalise_tool_result(raw[0]) if raw else ""

    for attribute in ("structuredContent", "structured_content"):
        structured = getattr(raw, attribute, None)
        if structured is not None:
            return _normalise_tool_result(structured)
    if isinstance(raw, dict):
        for key in ("structuredContent", "structured_content"):
            if raw.get(key) is not None:
                return _normalise_tool_result(raw[key])
        if "content" in raw and isinstance(raw["content"], (str, list)):
            return _normalise_tool_result(raw["content"])
        return raw

    content = getattr(raw, "content", None)
    if content is not None:
        return _normalise_tool_result(content)

    if hasattr(raw, "model_dump"):
        dumped = raw.model_dump()
        if isinstance(dumped, (dict, list)):
            return _normalise_tool_result(dumped)

    if isinstance(raw, list):
        if not raw:
            return []
        if raw and all(isinstance(item, str) for item in raw):
            return _normalise_tool_result("\n".join(raw))
        text_blocks = [
            item["text"]
            for item in raw
            if isinstance(item, dict)
            and item.get("type") == "text"
            and isinstance(item.get("text"), str)
        ]
        if text_blocks:
            return _normalise_tool_result("\n".join(text_blocks))
        return [_normalise_tool_result(item) for item in raw]

    if isinstance(raw, str):
        text = raw.strip()
        if text:
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError:
                return text
            if isinstance(parsed, (dict, list)):
                return parsed
            return text
        return ""
    return raw


def _result_size(result: Any) -> int:
    if isinstance(result, str):
        return len(result)
    try:
        return len(json.dumps(result, ensure_ascii=False))
    except (TypeError, ValueError):
        return len(str(result))


def _result_text(result: Any) -> str:
    if isinstance(result, str):
        return result
    try:
        return json.dumps(result, ensure_ascii=False, indent=2)
    except (TypeError, ValueError):
        return str(result)


class PakBusToolSession:
    def __init__(self, tools: dict[str, Any]) -> None:
        self._tools = tools

    @property
    def tool_names(self) -> tuple[str, ...]:
        return tuple(sorted(self._tools))

    async def call(self, name: str, arguments: dict[str, Any]) -> Any:
        tool = self._tools.get(name)
        if tool is None:
            raise PakBusUnavailable(f"PakBus does not currently provide the {name} tool.")

        raw_result = await asyncio.wait_for(
            tool.ainvoke(_adapt_tool_arguments(tool, arguments)),
            timeout=_TOOL_TIMEOUT_SECONDS,
        )
        result = _normalise_tool_result(raw_result)
        if name != "list_cities" and (result is None or result == ""):
            return []
        if not isinstance(result, (str, dict, list)) or (isinstance(result, str) and not result):
            raise PakBusUnavailable(f"PakBus returned an invalid response from {name}.")
        if _result_size(result) > _MAX_TOOL_RESULT_LENGTH:
            raise PakBusUnavailable(f"PakBus returned an oversized response from {name}.")
        return result

    def _groq_tool_definitions(self) -> list[dict[str, Any]]:
        definitions: list[dict[str, Any]] = []
        for name, tool in self._tools.items():
            parameters = _tool_input_schema(tool) or {"type": "object", "properties": {}}
            definitions.append({
                "type": "function",
                "function": {
                    "name": name,
                    "description": str(getattr(tool, "description", ""))[:1000],
                    "parameters": parameters,
                },
            })
        return definitions

    async def answer_with_groq_tools(
        self,
        prompt: str,
        city: str,
    ) -> dict[str, Any] | None:
        api_key = os.getenv("GROQ_API_KEY", "").strip().strip("\"'").strip()
        if not api_key or not self._tools:
            return None

        messages: list[dict[str, Any]] = [
            {
                "role": "system",
                "content": (
                    "Use the supplied PakBus tools to answer only about local public transport "
                    f"within the supported {city} city network. For journeys, resolve stops with find_places "
                    "before planning. Use actual tool results only; never invent routes, schedules, or fares. "
                    "PakBus does not book intercity tickets, reserve seats, process payments, or issue e-tickets."
                ),
            },
            {"role": "user", "content": prompt},
        ]
        tool_results: list[str] = []
        used_tools: list[str] = []

        try:
            for _ in range(_MAX_GROQ_TOOL_ROUNDS):
                payload = await asyncio.wait_for(
                    asyncio.to_thread(
                        _groq_tool_completion,
                        api_key,
                        messages,
                        self._groq_tool_definitions(),
                    ),
                    timeout=_GROQ_ATTEMPT_TIMEOUT_SECONDS,
                )
                choices = payload["choices"]
                if not choices or not isinstance(choices[0], dict):
                    return None
                message = choices[0].get("message")
                if not isinstance(message, dict):
                    return None
                tool_calls = message.get("tool_calls")
                if not isinstance(tool_calls, list) or not tool_calls:
                    return {
                        "answer": "\n\n".join(tool_results),
                        "tools": list(dict.fromkeys(used_tools)),
                    } if tool_results else None

                messages.append({
                    "role": "assistant",
                    "content": message.get("content") or "",
                    "tool_calls": tool_calls,
                })
                for tool_call in tool_calls:
                    if len(used_tools) >= _MAX_GROQ_TOOL_CALLS:
                        return None
                    function = tool_call.get("function") if isinstance(tool_call, dict) else None
                    name = function.get("name") if isinstance(function, dict) else None
                    arguments_text = function.get("arguments") if isinstance(function, dict) else None
                    call_id = tool_call.get("id") if isinstance(tool_call, dict) else None
                    if not isinstance(name, str) or not isinstance(call_id, str):
                        raise ValueError("Groq returned a malformed PakBus tool call.")
                    arguments = json.loads(arguments_text) if isinstance(arguments_text, str) else {}
                    if not isinstance(arguments, dict):
                        raise ValueError("Groq returned non-object PakBus tool arguments.")
                    if name != "list_cities":
                        arguments.setdefault("city", city)
                        if arguments["city"].casefold() != city.casefold():
                            raise ValueError("Groq selected a different PakBus city network.")
                    result = _result_text(await self.call(name, arguments))
                    used_tools.append(name)
                    tool_results.append(result)
                    messages.append({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": result,
                    })
            return None
        except Exception as exc:
            logger.warning(
                "PakBus Groq tool-calling failed; using deterministic MCP calls (%s).",
                type(exc).__name__,
            )
            return None


def _client() -> Any:
    global _CLIENT
    with _CLIENT_LOCK:
        if _CLIENT is None:
            try:
                from langchain_mcp_adapters.client import MultiServerMCPClient
            except ImportError as exc:
                raise PakBusUnavailable(
                    "The langchain-mcp-adapters dependency is not installed."
                ) from exc

            _CLIENT = MultiServerMCPClient({
                "pakbus": {
                    "transport": "streamable_http",
                    "url": os.getenv("PAKBUS_MCP_URL", "https://pakbus.app/mcp"),
                    "headers": {"User-Agent": "TriporaAI/1.0"},
                    "timeout": timedelta(seconds=8),
                    "sse_read_timeout": timedelta(seconds=8),
                }
            })
        return _CLIENT


async def _run_workflow(
    workflow: Callable[[PakBusToolSession], Awaitable[Any]],
) -> Any:
    from langchain_mcp_adapters.tools import load_mcp_tools

    async with _client().session("pakbus") as session:
        tools = await asyncio.wait_for(
            load_mcp_tools(session),
            timeout=_TOOL_TIMEOUT_SECONDS,
        )
        tool_map = {tool.name: tool for tool in tools}
        manifest: list[dict[str, Any]] = []
        for tool in tools:
            schema = _tool_input_schema(tool)
            manifest.append({
                "name": tool.name,
                "description": tool.description,
                "input_schema": schema,
            })
        with _TOOL_MANIFEST_LOCK:
            _TOOL_MANIFEST[:] = manifest
        logger.info("Discovered PakBus MCP tools: %s", ", ".join(sorted(tool_map)))
        return await workflow(PakBusToolSession(tool_map))


def _query_text(result: Any) -> str:
    return _result_text(result).strip()


def _query_items(result: Any) -> list[Any]:
    if isinstance(result, list):
        return result
    if isinstance(result, dict):
        for key in ("items", "results", "routes", "stops", "departures", "notices", "data"):
            nested = result.get(key)
            if isinstance(nested, list):
                return _query_items(nested)
        return [result]
    text = _query_text(result)
    return [
        line.strip().removeprefix("- ").strip()
        for line in text.splitlines()
        if line.strip()
    ]


def _query_place_id(result: Any) -> str | None:
    if isinstance(result, dict):
        for key in ("place_id", "placeId", "id", "stop_id", "stopId"):
            value = result.get(key)
            if isinstance(value, (str, int)):
                return str(value)
        for value in result.values():
            place_id = _query_place_id(value)
            if place_id:
                return place_id
    elif isinstance(result, list):
        for value in result:
            place_id = _query_place_id(value)
            if place_id:
                return place_id
    match = re.search(r"\bplace_id:\s*([a-z0-9]{1,32})\b", _query_text(result), re.IGNORECASE)
    return match.group(1) if match else None


def _query_city_names(result: Any) -> list[str]:
    if isinstance(result, str):
        names = [
            match.group(1).strip()
            for match in re.finditer(r"^\s*-\s*(.+?)(?:\s+\([^)]*\))?:", result, re.MULTILINE)
        ]
        if names:
            return names
        names = [
            line.strip().removeprefix("- ").strip()
            for line in result.splitlines()
            if line.strip() and "cities with pakbus routes" not in line.casefold()
        ]
        return names
    if isinstance(result, list):
        names: list[str] = []
        for item in result:
            names.extend(_query_city_names(item))
        return list(dict.fromkeys(names))
    if isinstance(result, dict):
        for key in ("cities", "items", "results", "data"):
            if key in result:
                names = _query_city_names(result[key])
                if names:
                    return names
        for key in ("name", "city", "city_name", "title"):
            value = result.get(key)
            if isinstance(value, str) and value.strip():
                return [value.strip()]
    return []


async def _handle_query(query: str, session: PakBusToolSession) -> dict[str, Any]:
    cities_response = await session.call("list_cities", {})
    cities_result = _query_text(cities_response)
    cities = _query_city_names(cities_response)
    result: dict[str, Any] = {
        "available": True,
        "summary": cities_result,
        "cities": cities,
        "routes": [],
        "stops": [],
        "departures": [],
        "notices": [],
    }

    normalized = query.casefold()
    city_matches: list[str] = []
    aliases: dict[str, str] = {}
    for city_name in cities:
        if isinstance(city_name, str) and city_name.strip():
            aliases[city_name.strip().casefold()] = city_name.strip()
    for line in cities_result.splitlines():
        match = re.match(r"\s*-\s*(.+?)(?:\s+\([^)]*\))?:\s*(.*)", line)
        if not match:
            continue
        city, details = match.groups()
        aliases[city.casefold()] = city
        serving = re.search(r"\balso serving\s+(.+)$", details, re.IGNORECASE)
        if serving:
            for alias in re.split(r",|\band\b", serving.group(1), flags=re.IGNORECASE):
                if alias.strip():
                    aliases[alias.strip().casefold()] = city
    for alias, city in aliases.items():
        if re.search(rf"\b{re.escape(alias)}\b", normalized):
            if city.casefold() not in {value.casefold() for value in city_matches}:
                city_matches.append(city)

    if re.search(
        r"\b(supported cities|cities supported|which cities|city list|cities with routes|"
        r"kon\s+kon\s+se\s+cities|kon\s+kon\s+se\s+shehr|kaun\s+se\s+shehar)\b",
        normalized,
    ):
        return result
    if len(city_matches) > 1:
        result["summary"] = (
            f"PakBus supports local journeys within one city network at a time. "
            f"This request mentions separate networks: {', '.join(city_matches)}."
        )
        return result
    city = city_matches[0] if city_matches else None
    if not city:
        result["summary"] = (
            f"{cities_result}\n\nName one supported PakBus city to look up its local routes, "
            "stops, departures, or service notices."
        )
        return result

    city_arg = {"city": city}
    place_pair: tuple[str, str] | None = None
    patterns = (
        r"\bfrom\s+(.+?)\s+to\s+(.+?)(?:\s+(?:in|within|using|via|by)\b|[?.!]|$)",
        r"\bbetween\s+(.+?)\s+and\s+(.+?)(?:\s+(?:in|within|using|via|by)\b|[?.!]|$)",
        r"\b(.+?)\s+se\s+(.+?)\s+(?:tak|ko)\b",
    )
    for pattern in patterns:
        match = re.search(pattern, query, re.IGNORECASE)
        if match:
            values = [value.strip(" ,.!?") for value in match.groups()]
            for alias in sorted(aliases, key=len, reverse=True):
                values = [
                    re.sub(rf"\b{re.escape(alias)}\b", "", value, flags=re.IGNORECASE).strip()
                    for value in values
                ]
            values = [re.sub(r"\s+", " ", value).strip() for value in values]
            if all(values):
                place_pair = (values[0], values[1])
                break

    sections: list[str] = []
    if place_pair:
        place_results = [
            await session.call("find_places", {"query": place, **city_arg})
            for place in place_pair
        ]
        result["stops"] = [item for response in place_results for item in _query_items(response)]
        sections.extend(_query_text(response) for response in place_results)
        place_ids = [_query_place_id(text) for text in place_results]
        if all(place_ids):
            journey = await session.call(
                "plan_journey",
                {"city": city, "from": place_ids[0], "to": place_ids[1]},
            )
            result["routes"] = _query_items(journey)
            sections.append(_query_text(journey))
        else:
            result["summary"] = "\n\n".join(sections)
            return result
    elif re.search(r"\b(notice|notices|disruption|disruptions|service change|closure|diversion)\b", normalized):
        route_match = re.search(r"\b[A-Z]{1,5}-\d{1,5}\b", query, re.IGNORECASE)
        arguments = {
            **city_arg,
            **({"route": route_match.group(0).upper()} if route_match else {}),
        }
        notice = await session.call("service_notices", arguments)
        result["notices"] = _query_items(notice)
        sections.append(_query_text(notice))
    elif re.search(r"\b(departure|departures|schedule|timetable|next bus|when does)\b", normalized):
        place_match = re.search(
            r"\b(?:near|around|at|from)\s+(.+?)(?:\s+(?:in|within)\b|[?.!]|$)",
            query,
            re.IGNORECASE,
        )
        if place_match:
            place_query = place_match.group(1).strip(" ,.!?")
            for alias in sorted(aliases, key=len, reverse=True):
                place_query = re.sub(
                    rf"\b{re.escape(alias)}\b", "", place_query, flags=re.IGNORECASE
                ).strip()
            place_text = await session.call(
                "find_places", {"query": place_query, **city_arg}
            )
            sections.append(_query_text(place_text))
            place_id = _query_place_id(place_text)
            if place_id:
                departures = await session.call(
                    "place_departures", {"city": city, "place": place_id}
                )
                result["stops"] = _query_items(place_text)
                result["departures"] = _query_items(departures)
                sections.append(_query_text(departures))
            else:
                result["stops"] = _query_items(place_text)
        else:
            result["summary"] = (
                f"Name a stop or nearby landmark in {city} to check its published departures."
            )
            return result
    elif re.search(r"\b(near|around|nearest|at)\b", normalized) and re.search(
        r"\b(stop|stops|station|stations|place|places)\b", normalized
    ):
        place_match = re.search(
            r"\b(?:near|around|at)\s+(.+?)(?:\s+(?:in|within)\b|[?.!]|$)",
            query,
            re.IGNORECASE,
        )
        if place_match:
            place_query = place_match.group(1).strip(" ,.!?")
            for alias in sorted(aliases, key=len, reverse=True):
                place_query = re.sub(
                    rf"\b{re.escape(alias)}\b", "", place_query, flags=re.IGNORECASE
                ).strip()
            stops = await session.call("find_places", {"query": place_query, **city_arg})
            result["stops"] = _query_items(stops)
            sections.append(_query_text(stops))
        else:
            route_match = re.search(r"\b[A-Z]{1,5}-\d{1,5}\b", query, re.IGNORECASE)
            arguments = {
                **city_arg,
                **({"route": route_match.group(0).upper()} if route_match else {}),
            }
            routes = await session.call("route_details", arguments)
            result["routes"] = _query_items(routes)
            result["stops"] = result["routes"]
            sections.append(_query_text(routes))
    else:
        routes = await session.call("route_details", city_arg)
        result["routes"] = _query_items(routes)
        if re.search(r"\b(stops?|stations?)\b", normalized):
            result["stops"] = result["routes"]
        sections.append(_query_text(routes))

    result["summary"] = "\n\n".join(sections)
    return result


def run_pakbus_workflow(
    workflow: str | Callable[[PakBusToolSession], Awaitable[Any]],
) -> Any:
    if isinstance(workflow, str):
        query = workflow

        async def query_workflow(session: PakBusToolSession) -> dict[str, Any]:
            return await _handle_query(query, session)

        workflow = query_workflow

    try:
        return asyncio.run(
            asyncio.wait_for(
                _run_workflow(workflow),
                timeout=_REQUEST_TIMEOUT_SECONDS,
            )
        )
    except PakBusUnavailable:
        raise
    except Exception as exc:
        logger.warning(
            "PakBus MCP request failed (%s).",
            type(exc).__name__,
            exc_info=True,
        )
        raise PakBusUnavailable("PakBus is currently unavailable.") from exc


def discovered_tool_schemas() -> list[dict[str, Any]]:
    with _TOOL_MANIFEST_LOCK:
        return [dict(tool) for tool in _TOOL_MANIFEST]
