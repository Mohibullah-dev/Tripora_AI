import asyncio
import unittest
from unittest.mock import Mock, patch

import agents
import main
from pakbus_mcp import (
    PakBusToolSession,
    PakBusUnavailable,
    _groq_tool_completion,
    _handle_query,
    run_pakbus_workflow,
)
from database import get_db
from fastapi.testclient import TestClient
from models import Base
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


CITY_CATALOG = """\
Cities with PakBus routes (2):
- Lahore (لاہور): 30 routes
- Rawalpindi (راولپنڈی): 36 routes, also serving Islamabad
"""


class FakePakBusSession:
    def __init__(self):
        self.calls = []

    async def call(self, name, arguments):
        self.calls.append((name, arguments))
        if name == "list_cities":
            return CITY_CATALOG
        if name == "find_places" and arguments["query"] == "Liberty Chowk":
            return 'Places matching "Liberty Chowk" in Lahore:\n- Liberty Chowk (Lahore). place_id: s4g7t, city: Lahore'
        if name == "find_places" and arguments["query"] == "Anarkali":
            return 'Places matching "Anarkali" in Lahore:\n- Anarkali (Lahore). place_id: ad58x, city: Lahore'
        if name == "plan_journey":
            return "Liberty Chowk to Anarkali, Lahore. Departure 6:22 AM; fare Rs. 25."
        if name == "route_details":
            return "Routes in Karachi:\n- 1, Karachi Breeze: Green Line."
        raise AssertionError(f"Unexpected PakBus tool call: {name} {arguments}")


class PakBusIntegrationTests(unittest.TestCase):
    def test_pakbus_tool_session_normalizes_supported_mcp_result_shapes(self):
        class ToolResult:
            structuredContent = None

            def __init__(self, content):
                self.content = content

        class FakeTool:
            args_schema = {
                "type": "object",
                "properties": {"city_name": {"type": "string"}},
            }

            def __init__(self, raw):
                self.raw = raw
                self.arguments = None

            async def ainvoke(self, arguments):
                self.arguments = arguments
                return self.raw

        payload = {"cities": ["Lahore", "Karachi"]}
        raw_results = [
            ({"content": [{"type": "text", "text": '{"cities":["Lahore","Karachi"]}'}]}, None),
            {"structuredContent": payload},
            [{"type": "text", "text": '{"cities":["Lahore","Karachi"]}'}],
            ToolResult([{"type": "text", "text": '{"cities":["Lahore","Karachi"]}'}]),
            '{"cities":["Lahore","Karachi"]}',
            payload,
            ["Lahore", "Karachi"],
            [],
        ]
        expected = [payload, payload, payload, payload, payload, payload, "Lahore\nKarachi", []]
        for raw, normalized in zip(raw_results, expected):
            with self.subTest(raw=raw):
                tool = FakeTool(raw)
                session = PakBusToolSession({"list_cities": tool})
                result = asyncio.run(session.call("list_cities", {"city": "Lahore"}))
                self.assertEqual(result, normalized)
                self.assertEqual(tool.arguments, {"city_name": "Lahore"})

        empty_secondary_tool = FakeTool("")
        empty_result = asyncio.run(
            PakBusToolSession({"plan_journey": empty_secondary_tool}).call(
                "plan_journey", {}
            )
        )
        self.assertEqual(empty_result, [])

    def test_run_pakbus_workflow_accepts_queries_and_async_callables(self):
        async def fake_run(workflow):
            return await workflow(FakePakBusSession())

        async def legacy_workflow(session):
            return await session.call("list_cities", {})

        with patch("pakbus_mcp._run_workflow", side_effect=fake_run):
            query_result = run_pakbus_workflow("Show supported cities")
            callable_result = run_pakbus_workflow(legacy_workflow)

        self.assertEqual(
            set(query_result),
            {"available", "summary", "cities", "routes", "stops", "departures", "notices"},
        )
        self.assertTrue(query_result["available"])
        self.assertEqual(query_result["cities"], ["Lahore", "Rawalpindi"])
        self.assertEqual(callable_result, CITY_CATALOG)

    def test_query_handler_resolves_departures_and_service_notices(self):
        class QuerySession:
            def __init__(self):
                self.calls = []

            async def call(self, name, arguments):
                self.calls.append((name, arguments))
                if name == "list_cities":
                    return "Cities with PakBus routes (1):\n- Karachi: 10 routes"
                if name == "find_places":
                    return "Places matching Clifton in Karachi:\n- Clifton (Karachi). place_id: c123, city: Karachi"
                if name == "place_departures":
                    return "Published departures from Clifton:\n- Green Line, 08:15 AM"
                if name == "service_notices":
                    return "Service notices in Karachi:\n- Route B-1 delayed"
                raise AssertionError(f"Unexpected PakBus tool call: {name} {arguments}")

        departures_session = QuerySession()
        departures = asyncio.run(
            _handle_query("Show departures near Clifton in Karachi", departures_session)
        )
        self.assertEqual(
            [name for name, _ in departures_session.calls],
            ["list_cities", "find_places", "place_departures"],
        )
        self.assertTrue(departures["departures"])

        notices_session = QuerySession()
        notices = asyncio.run(
            _handle_query("Show notices for route B-1 in Karachi", notices_session)
        )
        self.assertEqual(
            [name for name, _ in notices_session.calls],
            ["list_cities", "service_notices"],
        )
        self.assertEqual(notices_session.calls[-1][1]["route"], "B-1")
        self.assertTrue(notices["notices"])

    def test_pakbus_groq_tool_call_skips_when_no_active_chat_models_exist(self):
        with (
            patch("pakbus_mcp.get_active_groq_models", return_value=[]),
            patch("pakbus_mcp.requests.post") as post,
        ):
            with self.assertRaisesRegex(RuntimeError, "no active chat models"):
                _groq_tool_completion("groq-test", [], [])

        post.assert_not_called()

    def test_groq_tool_completion_retries_next_chat_model_after_http_400(self):
        bad_model = Mock(status_code=400)
        success = Mock(status_code=200)
        success.json.return_value = {"choices": [{"message": {"content": "ok"}}]}
        with (
            patch("pakbus_mcp.get_active_groq_models", return_value=["bad-model", "working-model"]),
            patch("pakbus_mcp.requests.post", side_effect=[bad_model, success]) as post,
        ):
            payload = _groq_tool_completion("groq-test", [], [])

        self.assertIn("choices", payload)
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in post.call_args_list],
            ["bad-model", "working-model"],
        )

    def run_with_fake_pakbus(self, prompts):
        sessions = []

        def fake_workflow(query):
            session = FakePakBusSession()
            sessions.append(session)
            return asyncio.run(_handle_query(query, session))

        with patch("agents.run_pakbus_workflow", side_effect=fake_workflow):
            plans = [agents.plan_trip(prompt) for prompt in prompts]
        return plans, sessions

    def test_english_and_roman_urdu_journeys_use_pakbus_tool_results(self):
        plans, sessions = self.run_with_fake_pakbus([
            "Plan a public transport journey from Liberty Chowk to Anarkali in Lahore.",
            "Liberty Chowk se Anarkali tak Lahore mein public transport route batao.",
        ])

        for plan in plans:
            self.assertEqual(plan["intent_type"], "local_transport")
            self.assertEqual(plan["pakbus_transport"]["tool"], "plan_journey")
            self.assertIn("fare Rs. 25", plan["pakbus_transport"]["answer"])
            self.assertEqual(plan["pakbus_transport"]["city"], "Lahore")
        for session in sessions:
            self.assertEqual(
                [name for name, _ in session.calls],
                ["list_cities", "find_places", "find_places", "plan_journey"],
            )

    def test_intercity_bus_requests_keep_existing_bus_pipeline(self):
        prompt = "Find buses from Lahore to Islamabad."
        self.assertFalse(agents._is_local_pakbus_query(prompt))
        self.assertEqual(agents._requested_agent(prompt), "bus")

    def test_intercity_city_pairs_never_route_to_pakbus_even_with_local_transit_terms(self):
        prompts = [
            "Lahore se Hunza public transport options",
            "Lahore to Skardu bus route",
            "Islamabad se Murree metro bus",
            "Karachi to Lahore Green Line",
        ]
        for prompt in prompts:
            with self.subTest(prompt=prompt):
                self.assertFalse(agents._is_local_pakbus_query(prompt))

    def test_single_city_public_transport_queries_use_pakbus(self):
        self.assertTrue(agents._is_local_pakbus_query("Public transport routes in Karachi"))
        self.assertTrue(agents._is_local_pakbus_query("Bus stops around Lahore"))

    def test_intercity_routes_and_dated_destination_prompts_retain_mode_selection(self):
        self.assertEqual(agents._requested_agent("Lahore se Hunza"), "transport")
        self.assertEqual(agents._requested_agent("Lahore to Karachi"), "transport")
        self.assertEqual(agents._requested_agent("Murree 22 December 2026"), "full_trip")

    def test_pakbus_mentions_route_directly_and_does_not_reuse_prior_intercity_trip(self):
        prompts = [
            "PakBus mein Pakistan ke kon kon se cities supported hain?",
            "Karachi mein Green Line ya public bus ke routes aur stops batao",
            "Show me Speedo routes in Lahore",
            "Where are the CDA bus stops?",
            "Tell me about the Orange Line",
            "Show local bus routes",
            "Find a metro bus stop",
        ]
        for prompt in prompts:
            with self.subTest(prompt=prompt):
                self.assertTrue(agents._is_local_pakbus_query(prompt))

        calls = []

        def fake_workflow(query):
            calls.append(query)
            return {
                "available": True,
                "summary": "PakBus response",
                "cities": [],
                "routes": ["Routes in Karachi"],
                "stops": [],
                "departures": [],
                "notices": [],
            }

        with patch("agents.run_pakbus_workflow", side_effect=fake_workflow):
            plan = agents.plan_trip(
                "Karachi mein Green Line ya public bus ke routes aur stops batao",
                prior_trip={"origin": "Lahore", "destination": "Hunza"},
            )

        self.assertEqual(calls, ["Karachi mein Green Line ya public bus ke routes aur stops batao"])
        self.assertEqual(plan["intent_type"], "local_transport")
        self.assertIsNone(plan["origin"])
        self.assertEqual(plan["destination"], "")

    def test_two_city_public_transport_journey_stays_with_intercity_planner(self):
        prompt = "Plan a public transport journey from Lahore to Islamabad."
        self.assertFalse(agents._is_local_pakbus_query(prompt))
        self.assertEqual(agents._requested_agent(prompt), "transport")

    def test_public_transport_without_a_city_does_not_assume_pakbus(self):
        prompt = "How can I travel from one location to another using public transport?"
        self.assertFalse(agents._is_local_pakbus_query(prompt))
        self.assertEqual(agents._requested_agent(prompt), "transport")

    def test_failed_groq_tool_selection_falls_back_to_real_route_details(self):
        class FailingGroqSession(FakePakBusSession):
            async def answer_with_groq_tools(self, prompt, city):
                raise RuntimeError("model unavailable")

            async def call(self, name, arguments):
                if name == "list_cities":
                    self.calls.append((name, arguments))
                    return "Cities with PakBus routes (1):\n- Karachi (کراچی): 10 routes"
                return await super().call(name, arguments)

        session = FailingGroqSession()

        with patch(
            "agents.run_pakbus_workflow",
            side_effect=lambda query: asyncio.run(_handle_query(query, session)),
        ):
            plan = agents.plan_trip("Mujhe Karachi mein bus ka route aur stops batao.")

        self.assertTrue(plan["pakbus_transport"]["available"])
        self.assertEqual(plan["pakbus_transport"]["tool"], "route_details")
        self.assertIn("Routes in Karachi", plan["pakbus_transport"]["answer"])
        self.assertEqual([name for name, _ in session.calls], ["list_cities", "route_details"])

    def test_unavailable_server_returns_an_explicit_fallback(self):
        with patch(
            "agents.run_pakbus_workflow",
            side_effect=PakBusUnavailable("service unavailable"),
        ):
            plan = agents.plan_trip("Show me available bus routes in Karachi.")

        self.assertFalse(plan["pakbus_transport"]["available"])
        self.assertIn("temporarily unavailable", plan["pakbus_transport"]["answer"])
        self.assertIn("haven't inferred", plan["pakbus_transport"]["answer"])


class PakBusChatEndpointTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.session_factory = sessionmaker(bind=self.engine, expire_on_commit=False)

        def override_db():
            session = self.session_factory()
            try:
                yield session
            finally:
                session.close()

        main.app.dependency_overrides[get_db] = override_db
        self.client = TestClient(main.app)

    def tearDown(self):
        main.app.dependency_overrides.clear()
        self.engine.dispose()

    def test_chat_endpoint_returns_and_saves_pakbus_results(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={
                "username": "PakBusTester",
                "email": "pakbus@example.test",
                "password": "StrongTest123",
            },
        )
        self.assertEqual(signup.status_code, 201, signup.text)
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        result = {
            "is_valid_travel_query": True,
            "intent_type": "local_transport",
            "destination": "Lahore",
            "days": 1,
            "travelers": 1,
            "reply_text": "PakBus local transport result",
            "budget": {},
            "pakbus_transport": {
                "provider": "PakBus",
                "title": "Public transport journey · Lahore",
                "answer": "Actual PakBus journey result.",
                "tool": "plan_journey",
                "city": "Lahore",
                "source_url": "https://pakbus.app",
                "available": True,
            },
        }
        with patch("main.plan_trip", return_value=result):
            response = self.client.post(
                "/api/chat/plan",
                headers=headers,
                json={"prompt": "Plan a public transport journey in Lahore."},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["pakbus_transport"]["answer"], "Actual PakBus journey result.")
        trip_id = response.json()["trip_id"]
        history = self.client.get("/api/trips", headers=headers)
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual(
            history.json()[0]["itinerary"]["pakbus_transport"]["tool"],
            "plan_journey",
        )
        self.assertEqual(history.json()[0]["id"], trip_id)


if __name__ == "__main__":
    unittest.main()
