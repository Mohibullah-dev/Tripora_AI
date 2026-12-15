from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

import json
import logging
import os
import re
import smtplib
import ssl
import time
import uuid
from email.message import EmailMessage
from html import escape
from io import BytesIO
from typing import Annotated, Any, Literal
from urllib.parse import urlencode

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
import requests
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from agents import plan_trip, plan_trip_stream
from auth import create_access_token, get_current_user, hash_password, verify_password
from database import get_db, init_db
from models import BusBooking, HotelBooking, TransportBooking, Trip, TripPhoto, User
from payments import (
    SafepayError,
    build_checkout_url,
    create_checkout_session,
    fetch_payment,
    is_valid_tracker_signature,
    validate_paid_payment,
)

UPLOADS_DIR = Path(os.getenv("UPLOADS_DIR", Path(__file__).resolve().parent / "uploads")).resolve()
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Tripora AI", version="1.0.0")
logger = logging.getLogger("tripora")

raw_origins = f"{os.getenv('CORS_ORIGINS', '')},{os.getenv('ALLOWED_ORIGINS', '')},{os.getenv('FRONTEND_URL', '')}"
configured_origins = [
    origin.strip().rstrip("/")
    for origin in raw_origins.split(",")
    if origin.strip()
]
allowed_origins = list(dict.fromkeys([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://tripora-ai-snowy.vercel.app",
    *configured_origins,
]))
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")


@app.on_event("startup")
def startup() -> None:
    init_db()


class SignupBody(BaseModel):
    username: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=72)


class LoginBody(BaseModel):
    email: str
    password: str


class PlanBody(BaseModel):
    prompt: str = Field(min_length=1, max_length=3000)
    trip_id: int | None = Field(default=None, ge=1)


class BookingBody(BaseModel):
    hotel_name: str | None = Field(default=None, max_length=180)


class HotelSelectionBody(BaseModel):
    hotel_name: str = Field(min_length=1, max_length=180)


class BusBookingBody(BaseModel):
    operator: str = Field(min_length=1, max_length=100)
    route: str = Field(min_length=1, max_length=255)
    travel_date: date
    seats: int = Field(ge=1, le=30)
    fare_per_seat_pkr: float = Field(gt=0, le=10_000_000)
    bus_class: str | None = Field(default=None, max_length=160)
    terminal_name: str | None = Field(default=None, max_length=500)
    departure_time: str | None = Field(default=None, max_length=80)
    arrival_time: str | None = Field(default=None, max_length=100)

    @field_validator("operator", "route")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field must not be empty.")
        return cleaned

    @field_validator("travel_date")
    @classmethod
    def require_current_or_future_date(cls, value: date) -> date:
        if value < date.today():
            raise ValueError("Travel date must be today or later.")
        return value


class TransportBookingBody(BaseModel):
    mode: Literal["train", "airplane"]
    operator: str = Field(min_length=1, max_length=120)
    route: str = Field(min_length=1, max_length=255)
    travel_date: date
    travelers: int = Field(ge=1, le=30)
    total_fare_pkr: float | None = Field(default=None, gt=0, le=100_000_000)

    @field_validator("operator", "route")
    @classmethod
    def strip_transport_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field must not be empty.")
        return cleaned

    @field_validator("travel_date")
    @classmethod
    def require_current_or_future_date(cls, value: date) -> date:
        if value < date.today():
            raise ValueError("Travel date must be today or later.")
        return value


class HotelBookingBody(BaseModel):
    hotel_name: str = Field(min_length=1, max_length=180)
    city: str = Field(min_length=1, max_length=120)
    hotel_address: str = Field(min_length=1, max_length=1000)
    check_in_date: date
    nights: int = Field(ge=1, le=30)
    rooms: int = Field(ge=1, le=10)
    guests: int = Field(ge=1, le=30)
    room_type: str = Field(min_length=1, max_length=160)
    rate_per_night_pkr: float = Field(gt=0, le=10_000_000)

    @field_validator("hotel_name", "city", "hotel_address", "room_type")
    @classmethod
    def strip_hotel_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field must not be empty.")
        return cleaned

    @field_validator("check_in_date")
    @classmethod
    def require_current_or_future_check_in(cls, value: date) -> date:
        if value < date.today():
            raise ValueError("Check-in date must be today or later.")
        return value


class PaymentSessionBody(BaseModel):
    booking_type: Literal["bus", "hotel"]
    booking_id: int = Field(ge=1)


class PaymentVerifyBody(PaymentSessionBody):
    tracker: str = Field(min_length=8, max_length=128)
    signature: str = Field(min_length=1, max_length=256)


class PaymentCallbackBody(PaymentVerifyBody):
    pass


def _user_json(user: User) -> dict[str, Any]:
    return {"id": user.id, "username": user.username, "email": user.email}


def _trip_itinerary(trip: Trip) -> dict[str, Any]:
    try:
        itinerary = json.loads(trip.itinerary_json)
    except json.JSONDecodeError:
        return {}
    return itinerary if isinstance(itinerary, dict) else {}


def _trip_json(trip: Trip) -> dict[str, Any]:
    itinerary = _trip_itinerary(trip)
    conversation = itinerary.get("conversation", []) if isinstance(itinerary, dict) else []
    messages = conversation if isinstance(conversation, list) else []
    original_prompt = next(
        (message.get("text", "") for message in messages if isinstance(message, dict) and message.get("role") == "user"),
        "",
    )
    title = " ".join(str(original_prompt).split())
    if title:
        title = f"{title[:67]}…" if len(title) > 68 else title
    else:
        title = f"{trip.destination} · {trip.days} Days"
    return {
        "id": trip.id,
        "title": title,
        "destination": trip.destination,
        "days": trip.days,
        "travelers": trip.travelers,
        "budget_pkr": trip.budget_pkr,
        "status": trip.status,
        "booking_ref": trip.booking_ref,
        "created_at": trip.created_at.isoformat(),
        "itinerary": itinerary,
        "conversation": messages,
        "messages": messages,
    }


def _bus_booking_json(booking: BusBooking) -> dict[str, Any]:
    return {
        "booking_type": "bus",
        "id": booking.id,
        "operator": booking.operator,
        "route": booking.route,
        "bus_class": booking.bus_class,
        "travel_date": booking.travel_date.isoformat(),
        "seats": booking.seats,
        "seat_numbers": booking.seat_numbers,
        "terminal_name": booking.terminal_name,
        "reporting_time": booking.reporting_time,
        "departure_time": booking.departure_time,
        "arrival_time": booking.arrival_time,
        "fare_per_seat_pkr": booking.fare_per_seat_pkr,
        "total_fare_pkr": booking.total_fare_pkr,
        "booking_reference": booking.booking_reference,
        "safepay_tracker": booking.safepay_tracker,
        "transaction_id": booking.transaction_id,
        "payment_method": booking.payment_method,
        "status": booking.status,
        "operator_confirmed": False,
        "paid_at": booking.paid_at.isoformat() if booking.paid_at else None,
        "email_delivery_status": booking.email_delivery_status,
        "email_delivery_error": booking.email_delivery_error,
        "created_at": booking.created_at.isoformat(),
    }


def _hotel_booking_json(booking: HotelBooking) -> dict[str, Any]:
    return {
        "booking_type": "hotel",
        "id": booking.id,
        "hotel_name": booking.hotel_name,
        "city": booking.city,
        "hotel_address": booking.hotel_address,
        "check_in_date": booking.check_in_date.isoformat(),
        "nights": booking.nights,
        "rooms": booking.rooms,
        "guests": booking.guests,
        "room_numbers": booking.room_numbers,
        "room_type": booking.room_type,
        "check_in_time": booking.check_in_time,
        "check_out_time": booking.check_out_time,
        "rate_per_night_pkr": booking.rate_per_night_pkr,
        "total_amount_pkr": booking.total_amount_pkr,
        "booking_reference": booking.booking_reference,
        "safepay_tracker": booking.safepay_tracker,
        "transaction_id": booking.transaction_id,
        "payment_method": booking.payment_method,
        "status": booking.status,
        "paid_at": booking.paid_at.isoformat() if booking.paid_at else None,
        "email_delivery_status": booking.email_delivery_status,
        "email_delivery_error": booking.email_delivery_error,
        "created_at": booking.created_at.isoformat(),
    }


def _transport_booking_json(booking: TransportBooking) -> dict[str, Any]:
    return {
        "booking_type": "transport",
        "id": booking.id,
        "mode": booking.mode,
        "operator": booking.operator,
        "route": booking.route,
        "travel_date": booking.travel_date.isoformat(),
        "travelers": booking.travelers,
        "total_fare_pkr": booking.total_fare_pkr,
        "booking_reference": booking.booking_reference,
        "status": booking.status,
        "operator_confirmed": False,
        "email_delivery_status": booking.email_delivery_status,
        "email_delivery_error": booking.email_delivery_error,
        "created_at": booking.created_at.isoformat(),
    }


def _send_booking_email(
    recipient: str,
    booking_reference: str,
    mode: str,
    status_text: str,
    fields: dict[str, Any],
) -> tuple[bool, str | None]:
    host = os.getenv("SMTP_HOST", "").strip()
    username = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASS", "")
    if not host or not username or not password:
        return False, "SMTP_HOST, SMTP_USER, and SMTP_PASS must be configured."
    try:
        port = int(os.getenv("SMTP_PORT", "587"))
    except ValueError:
        return False, "SMTP_PORT must be a valid port number."
    sender = os.getenv("SMTP_FROM", username).strip()
    safe_values = {key: escape(str(value)) for key, value in fields.items() if value is not None}
    rows = "".join(
        f"<tr><th align='left'>{escape(key.replace('_', ' ').title())}</th><td>{value}</td></tr>"
        for key, value in safe_values.items()
    )
    message = EmailMessage()
    message["Subject"] = f"Tripora {mode.title()} Voucher · {booking_reference}"
    message["From"] = sender
    message["To"] = recipient
    message.set_content(
        f"Tripora {mode} voucher {booking_reference}. {status_text}. "
        "This is an internal Tripora record and is not an operator-confirmed ticket."
    )
    message.add_alternative(
        "<html><body>"
        f"<h1>Tripora {escape(mode.title())} Voucher</h1>"
        f"<p><strong>Reference:</strong> {escape(booking_reference)}</p>"
        f"<p><strong>Status:</strong> {escape(status_text)}</p>"
        "<table>" + rows + "</table>"
        "<p>This is an internal Tripora voucher only. It is not an operator-confirmed "
        "reservation, ticket, or proof of payment. Confirm availability and complete "
        "the booking with the operator.</p>"
        "</body></html>",
        subtype="html",
    )
    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, context=ssl.create_default_context(), timeout=20) as smtp:
                smtp.login(username, password)
                smtp.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=20) as smtp:
                smtp.ehlo()
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
                smtp.login(username, password)
                smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        return False, f"SMTP delivery failed ({type(exc).__name__})."
    return True, None


def _deliver_booking_email(
    db: Session,
    user: User,
    booking: BusBooking | HotelBooking | TransportBooking,
    mode: str,
    fields: dict[str, Any],
) -> None:
    sent, error = _send_booking_email(
        user.email,
        booking.booking_reference,
        mode,
        booking.status,
        fields,
    )
    booking.email_delivery_status = "sent" if sent else "failed"
    booking.email_delivery_error = error
    if error:
        logger.warning("Booking email was not delivered for %s: %s", booking.booking_reference, error)
    db.commit()
    db.refresh(booking)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/config")
def public_config() -> dict[str, str]:
    return {"geoapify_api_key": os.getenv("GEOAPIFY_API_KEY", "").strip().strip("\"'")}


@app.post("/api/auth/signup", status_code=status.HTTP_201_CREATED)
def signup(body: SignupBody, db: Annotated[Session, Depends(get_db)]) -> dict[str, Any]:
    email = body.email.strip().lower()
    username = body.username.strip()
    if not username or "@" not in email:
        raise HTTPException(status_code=422, detail="Enter a valid username and email address.")
    if db.scalar(select(User).where((User.email == email) | (User.username == username))):
        raise HTTPException(status_code=409, detail="That username or email is already registered.")
    if len(body.password.encode("utf-8")) > 72:
        raise HTTPException(status_code=422, detail="Password must be no more than 72 UTF-8 bytes.")
    user = User(username=username, email=email, hashed_password=hash_password(body.password))
    db.add(user)
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That username or email is already registered.")
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": _user_json(user)}


@app.post("/api/auth/login")
def login(body: LoginBody, db: Annotated[Session, Depends(get_db)]) -> dict[str, Any]:
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if user is None or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": _user_json(user)}


@app.get("/api/auth/me")
def me(user: Annotated[User, Depends(get_current_user)]) -> dict[str, Any]:
    return _user_json(user)


@app.post("/api/chat/plan")
def chat_plan(
    body: PlanBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    prompt = body.prompt.strip()
    existing_trip, old_itinerary, conversation, prior_trip = _chat_context(body, db, user)
    try:
        result = plan_trip(prompt, prior_trip=prior_trip, recent_messages=conversation[-10:])
    except Exception as exc:
        logger.exception("Trip planning pipeline failed")
        raise HTTPException(status_code=502, detail=f"Trip planning failed: {type(exc).__name__}. Please try again.")
    return _save_chat_result(result, prompt, existing_trip, old_itinerary, conversation, db, user)


def _chat_context(
    body: PlanBody,
    db: Session,
    user: User,
) -> tuple[Trip | None, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    existing_trip = None
    old_itinerary: dict[str, Any] = {}
    conversation: list[dict[str, Any]] = []
    prior_trip: dict[str, Any] | None = None
    if body.trip_id is not None:
        existing_trip = db.scalar(
            select(Trip).where(Trip.id == body.trip_id, Trip.user_id == user.id)
        )
        if existing_trip is None:
            raise HTTPException(status_code=404, detail="Trip not found.")
        old_itinerary = _trip_itinerary(existing_trip)
        saved_conversation = old_itinerary.get("conversation", [])
        if isinstance(saved_conversation, list):
            conversation = [
                message for message in saved_conversation
                if isinstance(message, dict) and message.get("role") in {"user", "assistant"}
            ]
        prior_trip = {
            "destination": existing_trip.destination,
            "origin": old_itinerary.get("origin"),
            "days": existing_trip.days,
            "travelers": existing_trip.travelers,
            "travel_date": old_itinerary.get("travel_date"),
            "season": old_itinerary.get("season"),
            "traveler_group": old_itinerary.get("traveler_group"),
            "budget_tier": old_itinerary.get("budget_tier"),
            "budget_pkr": existing_trip.budget_pkr if existing_trip.budget_pkr and existing_trip.budget_pkr > 0 else None,
            "transport_mode": old_itinerary.get("transport_mode"),
            "language": old_itinerary.get("language", "english"),
        }
    return existing_trip, old_itinerary, conversation, prior_trip


def _save_chat_result(
    result: dict[str, Any],
    prompt: str,
    existing_trip: Trip | None,
    old_itinerary: dict[str, Any],
    conversation: list[dict[str, Any]],
    db: Session,
    user: User,
) -> dict[str, Any]:
    conversation.extend([
        {"role": "user", "text": prompt},
        {"role": "assistant", "text": result["reply_text"]},
    ])
    trip_id = None
    if result["is_valid_travel_query"] and result.get("destination"):
        result["conversation"] = conversation
        is_specialized_follow_up = (
            existing_trip is not None
            and old_itinerary.get("intent_type", "full_trip") == "full_trip"
            and result.get("intent_type", "full_trip") != "full_trip"
        )
        stored_result = result
        if is_specialized_follow_up:
            stored_result = dict(old_itinerary)
            route_fields = {
                "hotel": ("hotels", "hotels_available"),
                "transport": ("transport_mode", "transport_estimate", "transport_note", "flight_quotes"),
                "bus": ("bus_options", "bus_message", "transport_mode"),
                "local_transport": ("pakbus_transport",),
                "weather": ("weather",),
                "weather_only": ("weather",),
                "photos": ("images", "research", "research_message"),
            }.get(result.get("intent_type"), ())
            for field in route_fields:
                if field in result:
                    stored_result[field] = result[field]
            stored_result["last_intent_type"] = result.get("intent_type")
            stored_result["conversation"] = conversation
        budget_pkr = result.get("budget", {}).get("budget_pkr") or 0
        if existing_trip is None:
            trip = Trip(
                user_id=user.id,
                destination=result["destination"],
                days=1 if result.get("intent_type") == "advisory" else (result.get("days") or 1),
                travelers=result.get("travelers") or 1,
                budget_pkr=int(round(budget_pkr)),
                itinerary_json=json.dumps(stored_result, ensure_ascii=False),
            )
            db.add(trip)
            db.flush()
        else:
            trip = existing_trip
            if not is_specialized_follow_up:
                trip.destination = result["destination"]
                trip.days = result.get("days") or 1
                trip.travelers = result.get("travelers") or 1
                trip.budget_pkr = int(round(budget_pkr))
            trip.itinerary_json = json.dumps(stored_result, ensure_ascii=False)
        for image in result.get("images", []):
            db.add(TripPhoto(
                user_id=user.id,
                trip_id=trip.id,
                title=image.get("title") or result["destination"],
                image_url=image["image_url"],
                source_type="auto",
            ))
        db.commit()
        db.refresh(trip)
        trip_id = trip.id
    elif existing_trip is not None:
        old_itinerary["conversation"] = conversation
        existing_trip.itinerary_json = json.dumps(old_itinerary, ensure_ascii=False)
        db.commit()
        trip_id = existing_trip.id
    result["trip_id"] = trip_id
    return result


def _sse(event: dict[str, Any]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@app.post("/api/chat/stream")
def chat_stream(
    body: PlanBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> StreamingResponse:
    prompt = body.prompt.strip()
    existing_trip, old_itinerary, conversation, prior_trip = _chat_context(body, db, user)

    def event_stream():
        try:
            for event in plan_trip_stream(prompt, prior_trip=prior_trip, recent_messages=conversation[-10:]):
                if event.get("type") != "complete":
                    yield _sse(event)
                    continue
                result = _save_chat_result(
                    event["data"],
                    prompt,
                    existing_trip,
                    old_itinerary,
                    conversation,
                    db,
                    user,
                )
                for chunk in re.findall(r"\S+\s*", result["reply_text"]):
                    yield _sse({"type": "text", "text": chunk})
                    time.sleep(0.018)
                yield _sse({"type": "complete", "data": result})
        except Exception as exc:
            logger.exception("Streaming trip planning failed")
            yield _sse({
                "type": "error",
                "message": f"Trip planning failed: {type(exc).__name__}. Please try again.",
            })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


_AUDIO_EXTENSION_BY_MIME = {
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/ogg": ".ogg",
    "application/ogg": ".ogg",
    "audio/mp4": ".mp4",
    "video/mp4": ".mp4",
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
}
_ALLOWED_AUDIO_EXTENSIONS = {".webm", ".ogg", ".mp4", ".m4a", ".wav", ".mp3", ".mpeg", ".mpga"}


@app.post("/api/transcribe")
async def transcribe_audio(
    file: Annotated[UploadFile, File(...)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, str]:
    del user
    groq_key = os.getenv("GROQ_API_KEY", "").strip().strip("\"'").strip()
    if not groq_key:
        raise HTTPException(
            status_code=503,
            detail="Voice transcription is unavailable because GROQ_API_KEY is not configured.",
        )

    raw_content_type = (file.content_type or "").split(";")[0].strip().lower()
    suffix = Path(file.filename or "").suffix.lower()
    extension = _AUDIO_EXTENSION_BY_MIME.get(raw_content_type) or (
        suffix if suffix in _ALLOWED_AUDIO_EXTENSIONS else None
    )
    if not extension:
        raise HTTPException(
            status_code=415,
            detail="Unsupported audio format. Please record in webm, ogg, mp4, or wav.",
        )

    max_bytes = 25 * 1024 * 1024
    audio_bytes = await file.read(max_bytes + 1)
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="The recorded audio file is empty.")
    if len(audio_bytes) > max_bytes:
        raise HTTPException(status_code=413, detail="Audio recordings must be 25 MB or smaller.")

    mime_type = raw_content_type or f"audio/{extension.lstrip('.')}"
    safe_filename = f"recording{extension}"
    try:
        groq_response = requests.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {groq_key}"},
            files={"file": (safe_filename, audio_bytes, mime_type)},
            data={
                "model": "whisper-large-v3-turbo",
                "prompt": "Pakistan travel planning in English, Urdu, and Roman Urdu (Hunza, Skardu, Fairy Meadows, Swat, Lahore, Karachi, Islamabad).",
            },
            timeout=(8, 45),
        )
    except requests.RequestException as exc:
        logger.warning("Groq Whisper transcription request failed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Could not reach the speech transcription service. Please try again.",
        )

    payload = groq_response.json() if groq_response.headers.get("content-type", "").startswith("application/json") else {}
    if groq_response.status_code >= 400:
        err_msg = (
            payload.get("error", {}).get("message")
            if isinstance(payload.get("error"), dict)
            else None
        ) or "Speech transcription failed. Please try again."
        logger.warning("Groq Whisper returned status %s: %s", groq_response.status_code, err_msg)
        raise HTTPException(status_code=502, detail=err_msg)

    text = str(payload.get("text") or "").strip()
    if not text:
        raise HTTPException(
            status_code=422,
            detail="No speech was detected in the recording. Please try speaking clearly.",
        )
    return {"text": text}


@app.post("/api/trips/{trip_id}/hotels/select")
def select_hotel(
    trip_id: int,
    body: HotelSelectionBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    itinerary = _trip_itinerary(trip)
    hotel = next(
        (
            item for item in itinerary.get("hotels", [])
            if isinstance(item, dict) and item.get("name") == body.hotel_name
        ),
        None,
    )
    if hotel is None:
        raise HTTPException(status_code=404, detail="That hotel is not in this trip's verified hotel list.")
    itinerary["selected_hotel"] = hotel
    nightly_rate = hotel.get("price_per_night")
    currency = hotel.get("currency")
    hotel_estimate_pkr = None
    if isinstance(nightly_rate, (int, float)) and currency == "PKR":
        hotel_estimate_pkr = round(nightly_rate * trip.days, 2)
    budget = itinerary.get("budget")
    if not isinstance(budget, dict):
        budget = {}
    budget["hotel_estimate_pkr"] = hotel_estimate_pkr
    budget["hotel_estimate_nights"] = trip.days if hotel_estimate_pkr is not None else None
    itinerary["budget"] = budget
    trip.itinerary_json = json.dumps(itinerary, ensure_ascii=False)
    db.commit()
    return {
        "trip_id": trip.id,
        "selected_hotel": hotel,
        "hotel_estimate_pkr": hotel_estimate_pkr,
    }


@app.post("/api/trips/{trip_id}/book")
def book_trip(
    trip_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    body: BookingBody | None = None,
) -> dict[str, Any]:
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    if trip.status != "Booked":
        itinerary = json.loads(trip.itinerary_json)
        if body and body.hotel_name:
            hotel_names = {hotel.get("name") for hotel in itinerary.get("hotels", [])}
            if body.hotel_name not in hotel_names:
                raise HTTPException(status_code=422, detail="Choose a hotel from this trip's verified hotel list.")
            itinerary["selected_hotel"] = body.hotel_name
            trip.itinerary_json = json.dumps(itinerary, ensure_ascii=False)
        trip.status = "Booked"
        trip.booking_ref = f"TRP-{uuid.uuid4().hex[:6].upper()}"
        db.commit()
        db.refresh(trip)
    return {"trip_id": trip.id, "status": trip.status, "booking_ref": trip.booking_ref}


@app.get("/api/trips")
def list_trips(
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> list[dict[str, Any]]:
    trips = db.scalars(
        select(Trip)
        .where(Trip.user_id == user.id)
        .order_by(Trip.created_at.desc(), Trip.id.desc())
    ).all()
    return [_trip_json(trip) for trip in trips]


@app.post("/api/bookings/bus", status_code=status.HTTP_201_CREATED)
def create_bus_booking(
    body: BusBookingBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    booking = BusBooking(
        user_id=user.id,
        operator=body.operator,
        route=body.route,
        travel_date=body.travel_date,
        seats=body.seats,
        bus_class=body.bus_class,
        terminal_name=body.terminal_name,
        departure_time=body.departure_time,
        arrival_time=body.arrival_time,
        fare_per_seat_pkr=body.fare_per_seat_pkr,
        total_fare_pkr=round(body.fare_per_seat_pkr * body.seats, 2),
        booking_reference=f"TRP-BUS-{uuid.uuid4().hex[:4].upper()}",
    )
    db.add(booking)
    db.commit()
    db.refresh(booking)
    _deliver_booking_email(
        db,
        user,
        booking,
        "bus",
        {
            "operator": booking.operator,
            "route": booking.route,
            "travel_date": booking.travel_date,
            "seats": booking.seats,
            "total_fare_pkr": f"PKR {booking.total_fare_pkr:,.0f}",
            "payment": "Not yet paid",
        },
    )
    return _bus_booking_json(booking)


@app.post("/api/bookings/transport", status_code=status.HTTP_201_CREATED)
def create_transport_booking(
    body: TransportBookingBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    booking = TransportBooking(
        user_id=user.id,
        mode=body.mode,
        operator=body.operator,
        route=body.route,
        travel_date=body.travel_date,
        travelers=body.travelers,
        total_fare_pkr=body.total_fare_pkr,
        booking_reference=f"TRP-{uuid.uuid4().hex[:6].upper()}",
    )
    db.add(booking)
    db.commit()
    db.refresh(booking)
    fields = {
        "operator": booking.operator,
        "route": booking.route,
        "travel_date": booking.travel_date,
        "travelers": booking.travelers,
        "total_fare_pkr": f"PKR {booking.total_fare_pkr:,.0f}" if booking.total_fare_pkr is not None else "Not verified",
    }
    _deliver_booking_email(db, user, booking, booking.mode, fields)
    return _transport_booking_json(booking)


@app.post("/api/bookings/hotel", status_code=status.HTTP_201_CREATED)
def create_hotel_booking(
    body: HotelBookingBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    booking = HotelBooking(
        user_id=user.id,
        hotel_name=body.hotel_name,
        city=body.city,
        hotel_address=body.hotel_address,
        check_in_date=body.check_in_date,
        nights=body.nights,
        rooms=body.rooms,
        guests=body.guests,
        room_type=body.room_type,
        rate_per_night_pkr=body.rate_per_night_pkr,
        total_amount_pkr=round(body.rate_per_night_pkr * body.nights * body.rooms, 2),
        booking_reference=f"TRP-HTL-{uuid.uuid4().hex[:4].upper()}",
    )
    db.add(booking)
    db.commit()
    db.refresh(booking)
    _deliver_booking_email(
        db,
        user,
        booking,
        "hotel",
        {
            "hotel": booking.hotel_name,
            "city": booking.city,
            "check_in_date": booking.check_in_date,
            "nights": booking.nights,
            "rooms": booking.rooms,
            "total_amount_pkr": f"PKR {booking.total_amount_pkr:,.0f}",
            "payment": "Not yet paid",
        },
    )
    return _hotel_booking_json(booking)


@app.get("/api/bookings")
def list_bookings(
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, list[dict[str, Any]]]:
    bus_bookings = db.scalars(
        select(BusBooking)
        .where(BusBooking.user_id == user.id)
        .order_by(BusBooking.created_at.desc(), BusBooking.id.desc())
    ).all()
    hotel_bookings = db.scalars(
        select(HotelBooking)
        .where(HotelBooking.user_id == user.id)
        .order_by(HotelBooking.created_at.desc(), HotelBooking.id.desc())
    ).all()
    transport_bookings = db.scalars(
        select(TransportBooking)
        .where(TransportBooking.user_id == user.id)
        .order_by(TransportBooking.created_at.desc(), TransportBooking.id.desc())
    ).all()
    return {
        "bus_bookings": [_bus_booking_json(booking) for booking in bus_bookings],
        "hotel_bookings": [_hotel_booking_json(booking) for booking in hotel_bookings],
        "transport_bookings": [_transport_booking_json(booking) for booking in transport_bookings],
    }


def _find_booking(
    db: Session,
    booking_type: str,
    booking_id: int,
    user_id: int | None = None,
) -> BusBooking | HotelBooking | TransportBooking:
    model = {
        "bus": BusBooking,
        "hotel": HotelBooking,
        "transport": TransportBooking,
    }[booking_type]
    query = select(model).where(model.id == booking_id)
    if user_id is not None:
        query = query.where(model.user_id == user_id)
    booking = db.scalar(query)
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking not found.")
    return booking


def _booking_data(booking_type: str, booking: BusBooking | HotelBooking) -> dict[str, Any]:
    return _bus_booking_json(booking) if booking_type == "bus" else _hotel_booking_json(booking)


def _checkout_redirects(booking_type: str, booking_id: int) -> tuple[str, str]:
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173").strip().rstrip("/")
    query = urlencode({"type": booking_type, "id": booking_id})
    return (
        f"{frontend_url}/?payment=success&{query}",
        f"{frontend_url}/?payment=cancelled&{query}",
    )


@app.post("/api/payments/safepay/create-session")
def create_safepay_session(
    body: PaymentSessionBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, str]:
    booking = _find_booking(db, body.booking_type, body.booking_id, user.id)
    if booking.status != "Reserved / Ready to Pay":
        raise HTTPException(status_code=409, detail="Only unpaid reservations can start checkout.")
    amount = booking.total_fare_pkr if body.booking_type == "bus" else booking.total_amount_pkr
    redirect_url, cancel_url = _checkout_redirects(body.booking_type, booking.id)
    try:
        if booking.safepay_tracker:
            checkout = {
                "tracker": booking.safepay_tracker,
                "checkout_url": build_checkout_url(
                    booking.safepay_tracker,
                    booking.booking_reference,
                    redirect_url,
                    cancel_url,
                ),
            }
        else:
            checkout = create_checkout_session(
                amount,
                booking.booking_reference,
                redirect_url,
                cancel_url,
            )
    except SafepayError as exc:
        logger.warning("Safepay checkout initialization failed: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if not booking.safepay_tracker:
        booking.safepay_tracker = checkout["tracker"]
        db.commit()
    return {"checkout_url": checkout["checkout_url"], "tracker": checkout["tracker"]}


def _reporting_time(departure_time: str | None) -> str:
    if not departure_time:
        return "30 minutes before departure (confirm with operator)"
    for time_format in ("%I:%M %p", "%I %p", "%H:%M"):
        try:
            parsed = datetime.strptime(departure_time.strip(), time_format)
            return (parsed - timedelta(minutes=30)).strftime("%I:%M %p")
        except ValueError:
            continue
    return "30 minutes before departure (confirm with operator)"


def _assign_bus_seats(db: Session, booking: BusBooking) -> None:
    existing = db.scalars(
        select(BusBooking).where(
            BusBooking.operator == booking.operator,
            BusBooking.route == booking.route,
            BusBooking.travel_date == booking.travel_date,
            BusBooking.status == "Confirmed & Paid",
            BusBooking.id != booking.id,
        )
    ).all()
    occupied = {
        seat.strip()
        for item in existing
        for seat in (item.seat_numbers or "").split(",")
        if seat.strip()
    }
    available = [
        f"{row}{seat}"
        for row in range(1, 41)
        for seat in ("A", "B", "C", "D")
        if f"{row}{seat}" not in occupied
    ]
    if len(available) < booking.seats:
        raise HTTPException(status_code=409, detail="Tripora could not allocate enough internal seat labels.")
    booking.seat_numbers = ", ".join(available[:booking.seats])
    booking.terminal_name = booking.terminal_name or "Confirm exact terminal with the operator"
    booking.reporting_time = _reporting_time(booking.departure_time)
    booking.departure_time = booking.departure_time or "Confirm departure time with the operator"
    booking.arrival_time = booking.arrival_time or "Confirm estimated arrival with the operator"


def _assign_hotel_rooms(db: Session, booking: HotelBooking) -> None:
    existing = db.scalars(
        select(HotelBooking).where(
            HotelBooking.hotel_name == booking.hotel_name,
            HotelBooking.status == "Confirmed & Paid",
            HotelBooking.id != booking.id,
        )
    ).all()
    check_out = booking.check_in_date + timedelta(days=booking.nights)
    occupied: set[str] = set()
    for item in existing:
        item_check_out = item.check_in_date + timedelta(days=item.nights)
        if item.check_in_date < check_out and item_check_out > booking.check_in_date:
            occupied.update(
                room.strip()
                for room in (item.room_numbers or "").split(",")
                if room.strip()
            )
    available = [f"Room {number}" for number in range(201, 281) if f"Room {number}" not in occupied]
    if len(available) < booking.rooms:
        raise HTTPException(status_code=409, detail="Tripora could not allocate enough internal room labels.")
    booking.room_numbers = ", ".join(available[:booking.rooms])
    booking.check_in_time = "02:00 PM"
    booking.check_out_time = "12:00 PM"


def _payment_timestamp(payment: dict[str, Any]) -> datetime:
    charged_at = payment.get("charged_at")
    if isinstance(charged_at, dict):
        seconds = charged_at.get("seconds")
        if isinstance(seconds, (int, float)):
            return datetime.fromtimestamp(seconds, tz=timezone.utc)
    if isinstance(charged_at, str):
        try:
            parsed = datetime.fromisoformat(charged_at.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc)


def _confirm_payment(
    db: Session,
    booking_type: str,
    booking_id: int,
    tracker: str,
    signature: str,
    user_id: int | None = None,
) -> dict[str, Any]:
    booking = _find_booking(db, booking_type, booking_id, user_id)
    if booking.safepay_tracker != tracker:
        raise HTTPException(status_code=400, detail="Payment tracker does not match this booking.")
    if not is_valid_tracker_signature(tracker, signature):
        raise HTTPException(status_code=400, detail="Safepay payment signature is invalid.")
    if booking.status == "Confirmed & Paid":
        if booking.email_delivery_status != "sent":
            email_fields = (
                {
                    "operator": booking.operator,
                    "route": booking.route,
                    "travel_date": booking.travel_date,
                    "seats": booking.seats,
                    "total_fare_pkr": f"PKR {booking.total_fare_pkr:,.0f}",
                    "transaction_id": booking.transaction_id,
                }
                if booking_type == "bus"
                else {
                    "hotel": booking.hotel_name,
                    "city": booking.city,
                    "check_in_date": booking.check_in_date,
                    "nights": booking.nights,
                    "rooms": booking.rooms,
                    "total_amount_pkr": f"PKR {booking.total_amount_pkr:,.0f}",
                    "transaction_id": booking.transaction_id,
                }
            )
            _deliver_booking_email(db, booking.user, booking, booking_type, email_fields)
        return {"booking_type": booking_type, "booking": _booking_data(booking_type, booking)}
    if booking.status != "Reserved / Ready to Pay":
        raise HTTPException(status_code=409, detail="This reservation is no longer payable.")

    try:
        payment = fetch_payment(tracker)
        amount = booking.total_fare_pkr if booking_type == "bus" else booking.total_amount_pkr
        validate_paid_payment(payment, amount)
    except SafepayError as exc:
        logger.warning("Safepay payment verification did not complete: %s", exc)
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    tracker_data = payment.get("tracker")
    if not isinstance(tracker_data, dict):
        tracker_data = {}
    returned_tracker = tracker_data.get("token") or payment.get("tracker_token")
    if returned_tracker and returned_tracker != tracker:
        raise HTTPException(status_code=400, detail="Safepay returned a different payment tracker.")

    if booking_type == "bus":
        _assign_bus_seats(db, booking)
    else:
        _assign_hotel_rooms(db, booking)
    provider_transaction_id = (
        payment.get("transaction_id")
        or payment.get("reference")
        or tracker_data.get("reference")
    )
    booking.transaction_id = str(provider_transaction_id or f"TRP-TXN-{uuid.uuid4().hex[:10].upper()}")
    provider_method = payment.get("payment_method") or payment.get("method") or payment.get("gateway")
    booking.payment_method = str(provider_method or "Safepay Hosted Checkout")[:80]
    booking.status = "Confirmed & Paid"
    booking.paid_at = _payment_timestamp(payment)
    db.commit()
    db.refresh(booking)
    email_fields = (
        {
            "operator": booking.operator,
            "route": booking.route,
            "travel_date": booking.travel_date,
            "seats": booking.seats,
            "seat_numbers": booking.seat_numbers,
            "total_fare_pkr": f"PKR {booking.total_fare_pkr:,.0f}",
            "transaction_id": booking.transaction_id,
        }
        if booking_type == "bus"
        else {
            "hotel": booking.hotel_name,
            "city": booking.city,
            "check_in_date": booking.check_in_date,
            "nights": booking.nights,
            "rooms": booking.rooms,
            "room_numbers": booking.room_numbers,
            "total_amount_pkr": f"PKR {booking.total_amount_pkr:,.0f}",
            "transaction_id": booking.transaction_id,
        }
    )
    _deliver_booking_email(db, booking.user, booking, booking_type, email_fields)
    return {"booking_type": booking_type, "booking": _booking_data(booking_type, booking)}


@app.post("/api/payments/safepay/verify")
def verify_safepay_payment(
    body: PaymentVerifyBody,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    return _confirm_payment(
        db,
        body.booking_type,
        body.booking_id,
        body.tracker,
        body.signature,
        user.id,
    )


@app.get("/api/payments/safepay/callback")
def safepay_callback_get(
    db: Annotated[Session, Depends(get_db)],
    booking_type: Literal["bus", "hotel"] = Query(alias="type"),
    booking_id: int = Query(alias="id", ge=1),
    tracker: str = Query(min_length=8, max_length=128),
    sig: str | None = Query(default=None, min_length=1, max_length=256),
    signature: str | None = Query(default=None, min_length=1, max_length=256),
) -> dict[str, Any]:
    supplied_signature = signature or sig
    if not supplied_signature:
        raise HTTPException(status_code=422, detail="A Safepay signature is required.")
    return _confirm_payment(db, booking_type, booking_id, tracker, supplied_signature)


@app.post("/api/payments/safepay/callback")
def safepay_callback_post(
    body: PaymentCallbackBody,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    return _confirm_payment(
        db,
        body.booking_type,
        body.booking_id,
        body.tracker,
        body.signature,
    )


def _delete_booking(db: Session, booking_type: str, booking_id: int, user_id: int) -> None:
    booking = _find_booking(db, booking_type, booking_id, user_id)
    if booking.status == "Confirmed & Paid":
        raise HTTPException(status_code=409, detail="Paid bookings cannot be cancelled here.")
    if isinstance(booking, (BusBooking, HotelBooking)) and booking.safepay_tracker:
        raise HTTPException(
            status_code=409,
            detail="Checkout has started. Cancel it with Safepay before removing this reservation.",
        )
    db.delete(booking)
    db.commit()


@app.delete("/api/bookings/{booking_type}/{booking_id}")
def delete_booking(
    booking_type: Literal["bus", "hotel", "transport"],
    booking_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    _delete_booking(db, booking_type, booking_id, user.id)
    return {"status": "cancelled", "booking_type": booking_type, "id": booking_id}


@app.delete("/api/bookings/{booking_id}")
def delete_bus_booking(
    booking_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    _delete_booking(db, "bus", booking_id, user.id)
    return {"status": "cancelled", "id": booking_id}


@app.delete("/api/trips/{trip_id}")
def delete_trip(
    trip_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    db.execute(delete(TripPhoto).where(TripPhoto.trip_id == trip_id, TripPhoto.user_id == user.id))
    db.delete(trip)
    db.commit()
    return {"status": "deleted", "id": trip_id}


@app.get("/api/photos")
def list_photos(
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    trip_id: int | None = None,
) -> list[dict[str, Any]]:
    query = select(TripPhoto).where(TripPhoto.user_id == user.id)
    if trip_id is not None:
        query = query.where(TripPhoto.trip_id == trip_id)
    rows = db.scalars(query.order_by(TripPhoto.created_at.desc())).all()
    return [
        {"id": row.id, "trip_id": row.trip_id, "title": row.title, "image_url": row.image_url,
         "source_type": row.source_type, "created_at": row.created_at.isoformat()}
        for row in rows
    ]


@app.post("/api/photos", status_code=status.HTTP_201_CREATED)
async def add_photo(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "")
    if content_type.startswith("application/json"):
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid JSON body.")
        if not isinstance(body, dict):
            raise HTTPException(status_code=422, detail="Provide an image URL and optional title and trip.")
        image_url, title, trip_id = body.get("image_url"), body.get("title"), body.get("trip_id")
        file = None
    elif content_type.startswith("multipart/form-data"):
        form = await request.form()
        file = form.get("file")
        image_url, title, trip_id = form.get("image_url"), form.get("title"), form.get("trip_id")
    else:
        raise HTTPException(status_code=415, detail="Use JSON for an image URL or multipart form data for an upload.")
    if trip_id not in (None, ""):
        try:
            trip_id = int(trip_id)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Trip ID must be an integer.")
    else:
        trip_id = None
    if trip_id is not None:
        trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
        if trip is None:
            raise HTTPException(status_code=404, detail="Trip not found.")
    if isinstance(file, UploadFile):
        content = await file.read(8 * 1024 * 1024 + 1)
        if len(content) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Images must be 8 MB or smaller.")
        allowed_types = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}
        extension = allowed_types.get(file.content_type or "")
        if not extension:
            raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, WebP, or GIF image.")
        try:
            with Image.open(BytesIO(content)) as image:
                image.verify()
        except (UnidentifiedImageError, OSError):
            raise HTTPException(status_code=415, detail="The uploaded file is not a valid image.")
        filename = f"{uuid.uuid4().hex}{extension}"
        (UPLOADS_DIR / filename).write_bytes(content)
        image_url = f"/uploads/{filename}"
        title = title or (file.filename or "Trip photo")
    elif not image_url or not image_url.strip().startswith(("https://", "http://")):
        raise HTTPException(status_code=422, detail="Provide an http(s) image URL or upload an image.")
    row = TripPhoto(
        user_id=user.id,
        trip_id=trip_id,
        title=(title or "Trip photo").strip()[:180],
        image_url=image_url.strip(),
        source_type="manual",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "id": row.id, "trip_id": row.trip_id, "title": row.title,
        "image_url": row.image_url, "source_type": row.source_type,
        "created_at": row.created_at.isoformat(),
    }