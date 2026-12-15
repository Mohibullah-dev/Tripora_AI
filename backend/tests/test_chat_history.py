import os
import unittest
import json
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
from database import get_db, migrate_booking_schema
from models import Base


class ChatHistoryTests(unittest.TestCase):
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

    def test_chat_turns_are_saved_and_returned_newest_first(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "HistoryTester", "email": "history@example.test", "password": "StrongTest123"},
        )
        self.assertEqual(signup.status_code, 201)
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        plans = [
            {"is_valid_travel_query": True, "destination": "Hunza", "days": 3, "travelers": 2, "reply_text": "Hunza plan", "budget": {}},
            {"is_valid_travel_query": True, "destination": "Dubai", "days": 2, "travelers": 1, "reply_text": "Dubai plan", "budget": {}},
        ]
        with patch("main.plan_trip", side_effect=plans):
            for prompt in ("Plan a trip to Hunza", "Plan a trip to Dubai"):
                response = self.client.post("/api/chat/plan", headers=headers, json={"prompt": prompt})
                self.assertEqual(response.status_code, 200, response.text)

        history = self.client.get("/api/trips", headers=headers)
        self.assertEqual(history.status_code, 200)
        trips = history.json()
        self.assertEqual([trip["destination"] for trip in trips], ["Dubai", "Hunza"])
        self.assertEqual(trips[0]["conversation"], [
            {"role": "user", "text": "Plan a trip to Dubai"},
            {"role": "assistant", "text": "Dubai plan"},
        ])
        self.assertEqual(trips[0]["title"], "Plan a trip to Dubai")
        self.assertEqual(trips[0]["messages"], trips[0]["conversation"])
        self.assertEqual(trips[0]["itinerary"]["conversation"], trips[0]["conversation"])

    def test_follow_up_turn_updates_the_same_saved_chat_and_keeps_map_data(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "ChatContinuation", "email": "continuation@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        plans = [
            {
                "is_valid_travel_query": True,
                "destination": "Dubai",
                "days": 3,
                "travelers": 2,
                "reply_text": "Dubai ka 3 din ka plan.",
                "budget": {"budget_pkr": 500000},
                "map_markers": [{"name": "Dubai Mall", "lat": 25.2, "lng": 55.3}],
            },
            {
                "is_valid_travel_query": True,
                "destination": "Dubai",
                "days": 5,
                "travelers": 2,
                "reply_text": "Dubai ka 5 din ka plan.",
                "budget": {"budget_pkr": 500000},
                "map_markers": [{"name": "Dubai Mall", "lat": 25.2, "lng": 55.3}],
                "itinerary_days": [{"day": 1, "title": "Dubai", "activities": [], "note": ""}],
            },
        ]
        with patch("main.plan_trip", side_effect=plans) as planner:
            first = self.client.post(
                "/api/chat/plan",
                headers=headers,
                json={"prompt": "Mujhe 3 din Dubai trip plan do"},
            )
            self.assertEqual(first.status_code, 200, first.text)
            trip_id = first.json()["trip_id"]
            second = self.client.post(
                "/api/chat/plan",
                headers=headers,
                json={"prompt": "Isay 5 din ka kar do", "trip_id": trip_id},
            )
            self.assertEqual(second.status_code, 200, second.text)

        self.assertEqual(planner.call_args_list[1].kwargs["prior_trip"]["destination"], "Dubai")
        history = self.client.get("/api/trips", headers=headers)
        self.assertEqual(len(history.json()), 1)
        saved = history.json()[0]
        self.assertEqual(saved["days"], 5)
        self.assertEqual(saved["conversation"], [
            {"role": "user", "text": "Mujhe 3 din Dubai trip plan do"},
            {"role": "assistant", "text": "Dubai ka 3 din ka plan."},
            {"role": "user", "text": "Isay 5 din ka kar do"},
            {"role": "assistant", "text": "Dubai ka 5 din ka plan."},
        ])
        self.assertEqual(saved["itinerary"]["map_markers"][0]["name"], "Dubai Mall")

    def test_delete_is_owner_scoped_and_removes_linked_photos(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "TripOwner", "email": "owner@example.test", "password": "StrongTest123"},
        )
        owner_headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        with patch("main.plan_trip", return_value={
            "is_valid_travel_query": True,
            "destination": "Hunza",
            "days": 3,
            "travelers": 2,
            "reply_text": "Hunza plan",
            "budget": {},
            "images": [{"title": "Hunza", "image_url": "https://example.test/hunza.jpg"}],
        }):
            planned = self.client.post(
                "/api/chat/plan",
                headers=owner_headers,
                json={"prompt": "Plan a trip to Hunza"},
            )
        self.assertEqual(planned.status_code, 200)
        trip_id = planned.json()["trip_id"]
        other_signup = self.client.post(
            "/api/auth/signup",
            json={"username": "OtherUser", "email": "other@example.test", "password": "StrongTest123"},
        )
        other_headers = {"Authorization": f"Bearer {other_signup.json()['access_token']}"}

        forbidden = self.client.delete(f"/api/trips/{trip_id}", headers=other_headers)
        self.assertEqual(forbidden.status_code, 404)

        deleted = self.client.delete(f"/api/trips/{trip_id}", headers=owner_headers)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json(), {"status": "deleted", "id": trip_id})
        self.assertEqual(self.client.get("/api/trips", headers=owner_headers).json(), [])
        self.assertEqual(self.client.get("/api/photos", headers=owner_headers).json(), [])

    def test_select_hotel_is_owner_scoped_and_updates_saved_budget(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "HotelOwner", "email": "hotel-owner@example.test", "password": "StrongTest123"},
        )
        owner_headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        hotel = {
            "name": "Hunza View Hotel",
            "price_per_night": 12500,
            "currency": "PKR",
        }
        with patch("main.plan_trip", return_value={
            "is_valid_travel_query": True,
            "intent_type": "full_trip",
            "destination": "Hunza",
            "days": 3,
            "travelers": 2,
            "reply_text": "Hunza plan",
            "budget": {"budget_pkr": 100000},
            "hotels": [hotel],
        }):
            planned = self.client.post(
                "/api/chat/plan",
                headers=owner_headers,
                json={"prompt": "Plan a 3 day trip to Hunza"},
            )
        self.assertEqual(planned.status_code, 200, planned.text)
        trip_id = planned.json()["trip_id"]

        other_signup = self.client.post(
            "/api/auth/signup",
            json={"username": "HotelOther", "email": "hotel-other@example.test", "password": "StrongTest123"},
        )
        other_headers = {"Authorization": f"Bearer {other_signup.json()['access_token']}"}
        forbidden = self.client.post(
            f"/api/trips/{trip_id}/hotels/select",
            headers=other_headers,
            json={"hotel_name": hotel["name"]},
        )
        self.assertEqual(forbidden.status_code, 404)

        selected = self.client.post(
            f"/api/trips/{trip_id}/hotels/select",
            headers=owner_headers,
            json={"hotel_name": hotel["name"]},
        )
        self.assertEqual(selected.status_code, 200, selected.text)
        self.assertEqual(selected.json()["hotel_estimate_pkr"], 37500)
        history = self.client.get("/api/trips", headers=owner_headers).json()
        self.assertEqual(history[0]["itinerary"]["selected_hotel"], hotel)
        self.assertEqual(history[0]["itinerary"]["budget"]["hotel_estimate_pkr"], 37500)

    def test_bus_booking_create_list_and_cancel_are_user_scoped(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "BusOwner", "email": "bus-owner@example.test", "password": "StrongTest123"},
        )
        owner_headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        other_signup = self.client.post(
            "/api/auth/signup",
            json={"username": "BusOther", "email": "bus-other@example.test", "password": "StrongTest123"},
        )
        other_headers = {"Authorization": f"Bearer {other_signup.json()['access_token']}"}

        created = self.client.post(
            "/api/bookings/bus",
            headers=owner_headers,
            json={
                "operator": "Faisal Movers",
                "route": "Lahore → Gilgit → Hunza",
                "travel_date": "2030-01-15",
                "seats": 3,
                "fare_per_seat_pkr": 12500,
            },
        )
        self.assertEqual(created.status_code, 201, created.text)
        booking = created.json()
        self.assertEqual(booking["total_fare_pkr"], 37500)
        self.assertTrue(booking["booking_reference"].startswith("TRP-BUS-"))
        self.assertEqual(booking["status"], "Reserved / Ready to Pay")

        listed = self.client.get("/api/bookings", headers=owner_headers)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([item["id"] for item in listed.json()["bus_bookings"]], [booking["id"]])
        self.assertEqual(listed.json()["hotel_bookings"], [])
        self.assertEqual(
            self.client.get("/api/bookings", headers=other_headers).json(),
            {"bus_bookings": [], "hotel_bookings": [], "transport_bookings": []},
        )

        forbidden = self.client.delete(f"/api/bookings/{booking['id']}", headers=other_headers)
        self.assertEqual(forbidden.status_code, 404)
        removed = self.client.delete(f"/api/bookings/{booking['id']}", headers=owner_headers)
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(removed.json(), {"status": "cancelled", "id": booking["id"]})
        self.assertEqual(
            self.client.get("/api/bookings", headers=owner_headers).json(),
            {"bus_bookings": [], "hotel_bookings": [], "transport_bookings": []},
        )

    @patch("main._send_booking_email", return_value=(True, None))
    def test_train_voucher_is_saved_scoped_and_emailed(self, send_email):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "TrainVoucher", "email": "train-voucher@example.test", "password": "StrongTest123"},
        )
        owner_headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        created = self.client.post(
            "/api/bookings/transport",
            headers=owner_headers,
            json={
                "mode": "train",
                "operator": "Pakistan Railways",
                "route": "Lahore → Karachi",
                "travel_date": "2030-01-15",
                "travelers": 2,
                "total_fare_pkr": 18000,
            },
        )
        self.assertEqual(created.status_code, 201, created.text)
        voucher = created.json()
        self.assertRegex(voucher["booking_reference"], r"^TRP-[A-F0-9]{6}$")
        self.assertEqual(voucher["email_delivery_status"], "sent")
        self.assertFalse(voucher["operator_confirmed"])
        send_email.assert_called_once()

        listed = self.client.get("/api/bookings", headers=owner_headers)
        self.assertEqual(listed.json()["transport_bookings"][0]["id"], voucher["id"])
        self.assertEqual(listed.json()["bus_bookings"], [])
        self.assertEqual(listed.json()["hotel_bookings"], [])
        self.assertEqual(
            self.client.delete(f"/api/bookings/transport/{voucher['id']}", headers=owner_headers).status_code,
            200,
        )

    def test_hotel_booking_and_safepay_payment_flow(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "PaymentTester", "email": "payment@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

        unauthenticated = self.client.post(
            "/api/bookings/hotel",
            json={
                "hotel_name": "Hunza View",
                "city": "Hunza",
                "hotel_address": "Karimabad, Hunza",
                "check_in_date": "2030-01-15",
                "nights": 2,
                "rooms": 1,
                "guests": 2,
                "room_type": "Deluxe Mountain View",
                "rate_per_night_pkr": 14500,
            },
        )
        self.assertEqual(unauthenticated.status_code, 401)

        hotel = self.client.post(
            "/api/bookings/hotel",
            headers=headers,
            json={
                "hotel_name": "Hunza View",
                "city": "Hunza",
                "hotel_address": "Karimabad, Hunza",
                "check_in_date": "2030-01-15",
                "nights": 2,
                "rooms": 1,
                "guests": 2,
                "room_type": "Deluxe Mountain View",
                "rate_per_night_pkr": 14500,
            },
        )
        self.assertEqual(hotel.status_code, 201, hotel.text)
        hotel_booking = hotel.json()
        self.assertEqual(hotel_booking["total_amount_pkr"], 29000)
        self.assertTrue(hotel_booking["booking_reference"].startswith("TRP-HTL-"))
        self.assertEqual(hotel_booking["status"], "Reserved / Ready to Pay")

        with patch("main.create_checkout_session", return_value={
            "tracker": "track_testhotel123",
            "checkout_url": "https://sandbox.api.getsafepay.com/checkout/pay?tracker=track_testhotel123",
        }) as checkout:
            session = self.client.post(
                "/api/payments/safepay/create-session",
                headers=headers,
                json={"booking_type": "hotel", "booking_id": hotel_booking["id"]},
            )
        self.assertEqual(session.status_code, 200, session.text)
        self.assertEqual(session.json()["tracker"], "track_testhotel123")
        self.assertEqual(checkout.call_args.args[0], 29000)

        listed = self.client.get("/api/bookings", headers=headers)
        self.assertEqual(len(listed.json()["hotel_bookings"]), 1)
        self.assertEqual(listed.json()["hotel_bookings"][0]["safepay_tracker"], "track_testhotel123")

        payment = {
            "tracker": {
                "token": "track_testhotel123",
                "state": "TRACKER_ENDED",
                "purchase_totals": {"quote_amount": {"amount": 29000, "currency": "PKR"}},
            },
            "transaction_id": "safepay-tx-1",
            "payment_method": "JazzCash",
        }
        with patch("main.is_valid_tracker_signature", return_value=True), patch(
            "main.fetch_payment", return_value=payment
        ) as fetch:
            verified = self.client.post(
                "/api/payments/safepay/verify",
                headers=headers,
                json={
                    "booking_type": "hotel",
                    "booking_id": hotel_booking["id"],
                    "tracker": "track_testhotel123",
                    "signature": "valid-test-signature",
                },
            )
            again = self.client.post(
                "/api/payments/safepay/verify",
                headers=headers,
                json={
                    "booking_type": "hotel",
                    "booking_id": hotel_booking["id"],
                    "tracker": "track_testhotel123",
                    "signature": "valid-test-signature",
                },
            )
        self.assertEqual(verified.status_code, 200, verified.text)
        confirmed = verified.json()["booking"]
        self.assertEqual(confirmed["status"], "Confirmed & Paid")
        self.assertEqual(confirmed["room_numbers"], "Room 201")
        self.assertEqual(confirmed["check_in_time"], "02:00 PM")
        self.assertEqual(confirmed["transaction_id"], "safepay-tx-1")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(fetch.call_count, 1)

    def test_paid_bus_booking_gets_internal_seats_and_reporting_time(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "BusPayment", "email": "bus-payment@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        created = self.client.post(
            "/api/bookings/bus",
            headers=headers,
            json={
                "operator": "Faisal Movers",
                "route": "Lahore → Islamabad",
                "travel_date": "2030-01-15",
                "seats": 2,
                "fare_per_seat_pkr": 2500,
                "departure_time": "09:30 PM",
            },
        )
        self.assertEqual(created.status_code, 201, created.text)
        booking = created.json()

        with patch("main.create_checkout_session", return_value={
            "tracker": "track_testbus123",
            "checkout_url": "https://sandbox.api.getsafepay.com/checkout/pay?tracker=track_testbus123",
        }):
            checkout = self.client.post(
                "/api/payments/safepay/create-session",
                headers=headers,
                json={"booking_type": "bus", "booking_id": booking["id"]},
            )
        self.assertEqual(checkout.status_code, 200)

        payment = {
            "tracker": {
                "token": "track_testbus123",
                "state": "TRACKER_ENDED",
                "purchase_totals": {"quote_amount": {"amount": 5000, "currency": "PKR"}},
            }
        }
        with patch("main.is_valid_tracker_signature", return_value=True), patch(
            "main.fetch_payment", return_value=payment
        ):
            verified = self.client.post(
                "/api/payments/safepay/verify",
                headers=headers,
                json={
                    "booking_type": "bus",
                    "booking_id": booking["id"],
                    "tracker": "track_testbus123",
                    "signature": "valid-test-signature",
                },
            )
        self.assertEqual(verified.status_code, 200, verified.text)
        confirmed = verified.json()["booking"]
        self.assertEqual(confirmed["status"], "Confirmed & Paid")
        self.assertEqual(confirmed["seat_numbers"], "1A, 1B")
        self.assertEqual(confirmed["reporting_time"], "09:00 PM")
        self.assertEqual(confirmed["terminal_name"], "Confirm exact terminal with the operator")

    def test_booking_schema_migration_adds_columns_without_losing_existing_rows(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE bus_bookings (id INTEGER PRIMARY KEY, legacy_note TEXT)"))
            connection.execute(text("INSERT INTO bus_bookings (id, legacy_note) VALUES (7, 'keep me')"))
            connection.execute(text("CREATE TABLE hotel_bookings (id INTEGER PRIMARY KEY)"))

        migrate_booking_schema(engine)
        with engine.connect() as connection:
            existing = connection.execute(
                text("SELECT id, legacy_note FROM bus_bookings WHERE id = 7")
            ).one()
        self.assertEqual(existing, (7, "keep me"))
        self.assertIn("seat_numbers", {column["name"] for column in inspect(engine).get_columns("bus_bookings")})
        self.assertIn("safepay_tracker", {column["name"] for column in inspect(engine).get_columns("hotel_bookings")})
        engine.dispose()

    def test_chat_stream_emits_progress_text_and_persisted_result(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "StreamTester", "email": "stream@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        plan = {
            "intent_type": "full_trip",
            "is_valid_travel_query": True,
            "destination": "Hunza",
            "days": 2,
            "travelers": 1,
            "reply_text": "Here is your Hunza plan.",
            "budget": {},
            "itinerary_days": [],
        }
        with patch("main.plan_trip_stream", return_value=iter([
            {"type": "status", "text": "Finding hotels, rates, and guest-review sources…"},
            {"type": "complete", "data": plan},
        ])):
            response = self.client.post(
                "/api/chat/stream",
                headers=headers,
                json={"prompt": "Plan a 2 day trip to Hunza"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "text/event-stream; charset=utf-8")
        events = [
            json.loads(block.removeprefix("data: ").strip())
            for block in response.text.strip().split("\n\n")
            if block.startswith("data: ")
        ]
        self.assertEqual(events[0], {"type": "status", "text": "Finding hotels, rates, and guest-review sources…"})
        self.assertEqual(events[1], {"type": "text", "text": "Here "})
        self.assertEqual(events[-1]["type"], "complete")
        self.assertIsNotNone(events[-1]["data"]["trip_id"])
        self.assertEqual(events[-1]["data"]["reply_text"], plan["reply_text"])
        self.assertEqual(len(self.client.get("/api/trips", headers=headers).json()), 1)

    def test_cors_allows_both_local_frontend_origins(self):
        for origin in ("http://localhost:5173", "http://127.0.0.1:5173"):
            response = self.client.options(
                "/api/trips",
                headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
            )
            self.assertEqual(response.headers.get("access-control-allow-origin"), origin)

    def test_weather_only_follow_up_does_not_receive_zero_budget_from_prior_trip(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "WeatherTester", "email": "weather@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
        first_plan = {
            "intent_type": "full_trip",
            "is_valid_travel_query": True,
            "destination": "Hunza",
            "days": 3,
            "travelers": 2,
            "reply_text": "Hunza plan",
            "budget": {},
        }
        weather_plan = {
            "intent_type": "weather_only",
            "is_valid_travel_query": True,
            "destination": "Karachi",
            "days": 4,
            "forecast_days": 4,
            "travelers": 1,
            "reply_text": "Karachi 4-day forecast.",
            "weather": {"available": True, "temperature_c": 26, "condition": "clear sky", "forecast": []},
            "hotels": [],
            "itinerary_days": [],
            "budget": {},
        }
        with patch("main.plan_trip", side_effect=[first_plan, weather_plan]) as planner:
            first = self.client.post("/api/chat/plan", headers=headers, json={"prompt": "Plan a 3 day Hunza trip"})
            self.assertEqual(first.status_code, 200)
            trip_id = first.json()["trip_id"]
            second = self.client.post(
                "/api/chat/plan",
                headers=headers,
                json={"prompt": "next 4 days temprcher in krachi", "trip_id": trip_id},
            )
            self.assertEqual(second.status_code, 200)

        self.assertIsNone(planner.call_args_list[1].kwargs["prior_trip"]["budget_pkr"])
        self.assertEqual(planner.call_args_list[1].kwargs["recent_messages"], [
            {"role": "user", "text": "Plan a 3 day Hunza trip"},
            {"role": "assistant", "text": "Hunza plan"},
        ])
        self.assertEqual(second.json()["intent_type"], "weather_only")
        self.assertEqual(second.json()["destination"], "Karachi")

    def test_transcribe_endpoint_uses_groq_whisper_and_handles_errors(self):
        signup = self.client.post(
            "/api/auth/signup",
            json={"username": "VoiceTester", "email": "voice@example.test", "password": "StrongTest123"},
        )
        headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

        groq_ok = Mock()
        groq_ok.status_code = 200
        groq_ok.headers = {"content-type": "application/json"}
        groq_ok.json.return_value = {"text": "Plan a 3 day trip to Hunza"}

        with (
            patch.dict(os.environ, {"GROQ_API_KEY": "groq-test-key"}),
            patch("main.requests.post", return_value=groq_ok) as post_call,
        ):
            res = self.client.post(
                "/api/transcribe",
                headers=headers,
                files={"file": ("voice-prompt.webm", b"fake-webm-audio", "audio/webm; codecs=opus")},
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json(), {"text": "Plan a 3 day trip to Hunza"})
        self.assertEqual(post_call.call_args.kwargs["data"]["model"], "whisper-large-v3-turbo")

        groq_empty = Mock()
        groq_empty.status_code = 200
        groq_empty.headers = {"content-type": "application/json"}
        groq_empty.json.return_value = {"text": "   "}
        with (
            patch.dict(os.environ, {"GROQ_API_KEY": "groq-test-key"}),
            patch("main.requests.post", return_value=groq_empty),
        ):
            empty_res = self.client.post(
                "/api/transcribe",
                headers=headers,
                files={"file": ("voice-prompt.ogg", b"fake-ogg-audio", "audio/ogg")},
            )
        self.assertEqual(empty_res.status_code, 422)
        self.assertIn("No speech", empty_res.json()["detail"])

        with patch.dict(os.environ, {"GROQ_API_KEY": ""}):
            missing_key_res = self.client.post(
                "/api/transcribe",
                headers=headers,
                files={"file": ("voice-prompt.wav", b"fake-wav", "audio/wav")},
            )
        self.assertEqual(missing_key_res.status_code, 503)
        self.assertIn("GROQ_API_KEY", missing_key_res.json()["detail"])


if __name__ == "__main__":
    unittest.main()
