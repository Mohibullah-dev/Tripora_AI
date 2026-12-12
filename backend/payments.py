import hashlib
import hmac
import logging
import os
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import quote, urlencode

import requests

logger = logging.getLogger("tripora.payments")


class SafepayError(Exception):
    pass


def _environment() -> tuple[str, str]:
    environment = os.getenv("SAFEPAY_ENV", "sandbox").strip().strip("\"'").lower()
    endpoints = {
        "sandbox": "https://sandbox.api.getsafepay.com",
        "production": "https://api.getsafepay.com",
    }
    if environment not in endpoints:
        raise SafepayError("SAFEPAY_ENV must be sandbox or production.")
    return environment, endpoints[environment]


def _public_api_key() -> str:
    return (
        os.getenv("SAFEPAY_PUBLIC_KEY")
        or os.getenv("SAFEPAY_API_KEY")
        or ""
    ).strip().strip("\"'")


def _secret_key() -> str:
    return os.getenv("SAFEPAY_SECRET_KEY", "").strip().strip("\"'")


def create_checkout_session(
    amount_pkr: float,
    booking_reference: str,
    redirect_url: str,
    cancel_url: str,
) -> dict[str, str]:
    api_key = _public_api_key()
    if not api_key:
        raise SafepayError("Safepay API key is not configured.")
    numeric_amount = round(float(amount_pkr), 2)
    if numeric_amount <= 0:
        raise SafepayError("Payment amount must be greater than zero.")
    payload_amount: int | float = int(numeric_amount) if numeric_amount.is_integer() else numeric_amount
    environment, base_url = _environment()
    try:
        response = requests.post(
            f"{base_url}/order/v1/init",
            json={
                "client": api_key,
                "amount": payload_amount,
                "currency": "PKR",
                "environment": environment,
            },
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            timeout=(5, 20),
        )
        if not response.ok:
            logger.warning(
                "Safepay /order/v1/init failed (status=%s, env=%s): %s",
                response.status_code,
                environment,
                response.text[:300],
            )
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as exc:
        logger.warning("Safepay checkout session initialization error: %s", type(exc).__name__)
        raise SafepayError("Safepay could not initialize this payment.") from exc

    data = payload.get("data") if isinstance(payload, dict) else None
    tracker = data.get("token") if isinstance(data, dict) else None
    if not isinstance(tracker, str) or not tracker.startswith("track_"):
        logger.warning("Safepay /order/v1/init returned unexpected payload structure without tracker token.")
        raise SafepayError("Safepay returned an invalid payment tracker.")

    return {
        "tracker": tracker,
        "checkout_url": build_checkout_url(tracker, booking_reference, redirect_url, cancel_url),
    }


def build_checkout_url(
    tracker: str,
    booking_reference: str,
    redirect_url: str,
    cancel_url: str,
) -> str:
    environment, base_url = _environment()
    checkout_params = urlencode({
        "beacon": tracker,
        "source": "custom",
        "order_id": booking_reference,
        "redirect_url": redirect_url,
        "cancel_url": cancel_url,
        "env": environment,
    })
    return f"{base_url}/checkout/pay?{checkout_params}"


def is_valid_tracker_signature(tracker: str, signature: str) -> bool:
    secret_key = _secret_key()
    if not secret_key or not tracker or not signature:
        return False
    expected = hmac.new(
        secret_key.encode("utf-8"),
        tracker.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    try:
        return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))
    except UnicodeEncodeError:
        return False


def fetch_payment(tracker: str) -> dict[str, Any]:
    secret_key = _secret_key()
    if not secret_key:
        raise SafepayError("Safepay secret key is not configured.")
    _, base_url = _environment()
    try:
        response = requests.get(
            f"{base_url}/reporter/api/v1/payments/{quote(tracker, safe='')}",
            headers={
                "Accept": "application/json",
                "X-SFPY-MERCHANT-SECRET": secret_key,
            },
            timeout=(5, 20),
        )
        if not response.ok:
            logger.warning(
                "Safepay payment lookup failed (status=%s): %s",
                response.status_code,
                response.text[:300],
            )
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as exc:
        logger.warning("Safepay payment lookup error: %s", type(exc).__name__)
        raise SafepayError("Safepay payment status could not be verified.") from exc
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, dict):
        raise SafepayError("Safepay returned an invalid payment status.")
    return data


def validate_paid_payment(payment: dict[str, Any], expected_amount_pkr: float) -> None:
    tracker_data = payment.get("tracker")
    if not isinstance(tracker_data, dict):
        tracker_data = {}
    state = tracker_data.get("state") or payment.get("state")
    if state != "TRACKER_ENDED":
        raise SafepayError("Safepay has not confirmed this payment as paid.")

    purchase_totals = tracker_data.get("purchase_totals")
    if not isinstance(purchase_totals, dict):
        purchase_totals = {}
    quote_amount = purchase_totals.get("quote_amount")
    if not isinstance(quote_amount, dict):
        quote_amount = {}
    currency = (
        quote_amount.get("currency")
        or tracker_data.get("currency")
        or payment.get("currency")
    )
    if currency is None or str(currency).upper() != "PKR":
        raise SafepayError("Safepay did not confirm this payment in PKR.")

    amounts = [
        payment.get("amount"),
        tracker_data.get("amount"),
        quote_amount.get("amount"),
    ]
    expected = Decimal(str(expected_amount_pkr))
    verified_amount = False
    for amount in amounts:
        if amount is None or isinstance(amount, bool):
            continue
        try:
            actual = Decimal(str(amount))
        except InvalidOperation:
            continue
        if actual == expected or actual / Decimal(100) == expected:
            verified_amount = True
        else:
            raise SafepayError("Safepay payment amount does not match the booking total.")
    if not verified_amount:
        raise SafepayError("Safepay payment amount does not match the booking total.")
