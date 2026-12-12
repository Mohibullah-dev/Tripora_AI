import hashlib
import hmac
import os
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlparse

from payments import (
    SafepayError,
    create_checkout_session,
    is_valid_tracker_signature,
    validate_paid_payment,
)


class SafepayHelperTests(unittest.TestCase):
    def test_create_checkout_session_uses_sandbox_order_init_and_checkout_url(self):
        response = Mock()
        response.json.return_value = {"data": {"token": "track_test12345"}}
        with patch.dict(os.environ, {"SAFEPAY_API_KEY": "test-key", "SAFEPAY_ENV": "sandbox"}), patch(
            "payments.requests.post", return_value=response
        ) as post:
            result = create_checkout_session(
                14500,
                "TRP-HTL-1234",
                "http://localhost:5173/?payment=success&type=hotel&id=1",
                "http://localhost:5173/?payment=cancelled&type=hotel&id=1",
            )

        self.assertEqual(post.call_args.args[0], "https://sandbox.api.getsafepay.com/order/v1/init")
        self.assertEqual(post.call_args.kwargs["json"]["amount"], 14500)
        self.assertEqual(post.call_args.kwargs["json"]["currency"], "PKR")
        checkout = urlparse(result["checkout_url"])
        self.assertEqual(checkout.netloc, "sandbox.api.getsafepay.com")
        self.assertEqual(parse_qs(checkout.query)["beacon"], ["track_test12345"])
        self.assertEqual(parse_qs(checkout.query)["source"], ["custom"])
        self.assertEqual(parse_qs(checkout.query)["order_id"], ["TRP-HTL-1234"])
        self.assertEqual(parse_qs(checkout.query)["env"], ["sandbox"])
        self.assertIn("payment=success", parse_qs(checkout.query)["redirect_url"][0])

    def test_create_checkout_session_supports_safepay_public_key_and_integer_amount(self):
        response = Mock(ok=True, status_code=200)
        response.json.return_value = {"data": {"token": "track_pub12345"}}
        with patch.dict(
            os.environ,
            {"SAFEPAY_PUBLIC_KEY": "sec_public_key", "SAFEPAY_API_KEY": "", "SAFEPAY_ENV": "sandbox"},
        ), patch("payments.requests.post", return_value=response) as post:
            result = create_checkout_session(
                5000.0,
                "TRP-BUS-9999",
                "http://localhost:5173/?payment=success&type=bus&id=9",
                "http://localhost:5173/?payment=cancelled&type=bus&id=9",
            )

        self.assertEqual(post.call_args.kwargs["json"]["client"], "sec_public_key")
        self.assertEqual(post.call_args.kwargs["json"]["amount"], 5000)
        self.assertIsInstance(post.call_args.kwargs["json"]["amount"], int)
        self.assertEqual(parse_qs(urlparse(result["checkout_url"]).query)["beacon"], ["track_pub12345"])

    def test_tracker_signature_is_hmac_sha256_and_rejects_non_ascii(self):
        tracker = "track_test12345"
        signature = hmac.new(b"test-secret", tracker.encode(), hashlib.sha256).hexdigest()
        with patch.dict(os.environ, {"SAFEPAY_SECRET_KEY": "test-secret"}):
            self.assertTrue(is_valid_tracker_signature(tracker, signature))
            self.assertFalse(is_valid_tracker_signature(tracker, "signature-💳"))

    def test_paid_payment_validation_handles_malformed_nested_provider_data(self):
        malformed = {
            "tracker": {
                "state": "TRACKER_ENDED",
                "purchase_totals": ["not", "an", "object"],
            }
        }
        with self.assertRaises(SafepayError):
            validate_paid_payment(malformed, 14500)

    def test_paid_payment_validation_requires_matching_pkr_amount(self):
        payment = {
            "tracker": {
                "state": "TRACKER_ENDED",
                "purchase_totals": {"quote_amount": {"amount": 1450000, "currency": "PKR"}},
            }
        }
        validate_paid_payment(payment, 14500)
        with self.assertRaises(SafepayError):
            validate_paid_payment(payment, 15000)


if __name__ == "__main__":
    unittest.main()
