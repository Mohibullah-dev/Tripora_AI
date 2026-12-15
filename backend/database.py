import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

from models import Base

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

database_url = (os.getenv("DATABASE_URL") or "sqlite:///./tripora.db").strip().strip("\"'")
if database_url.startswith("postgres://"):
    database_url = "postgresql://" + database_url[len("postgres://"):]

connect_args = {"check_same_thread": False} if database_url.startswith("sqlite") else {}
engine = create_engine(database_url, pool_pre_ping=True, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def migrate_booking_schema(bind=engine) -> None:
    additions = {
        "bus_bookings": {
            "user_id": "INTEGER",
            "operator": "VARCHAR(100)",
            "route": "VARCHAR(255)",
            "travel_date": "DATE",
            "seats": "INTEGER",
            "fare_per_seat_pkr": "FLOAT",
            "total_fare_pkr": "FLOAT",
            "booking_reference": "VARCHAR(24)",
            "status": "VARCHAR(40)",
            "created_at": "TIMESTAMP WITH TIME ZONE",
            "bus_class": "VARCHAR(160)",
            "seat_numbers": "VARCHAR(300)",
            "terminal_name": "TEXT",
            "reporting_time": "VARCHAR(80)",
            "departure_time": "VARCHAR(80)",
            "arrival_time": "VARCHAR(100)",
            "safepay_tracker": "VARCHAR(128)",
            "transaction_id": "VARCHAR(128)",
            "payment_method": "VARCHAR(80)",
            "paid_at": "TIMESTAMP WITH TIME ZONE",
            "email_delivery_status": "VARCHAR(20) DEFAULT 'pending'",
            "email_delivery_error": "TEXT",
        },
        "hotel_bookings": {
            "user_id": "INTEGER",
            "hotel_name": "VARCHAR(180)",
            "city": "VARCHAR(120)",
            "hotel_address": "TEXT",
            "check_in_date": "DATE",
            "nights": "INTEGER",
            "rooms": "INTEGER",
            "guests": "INTEGER",
            "room_numbers": "VARCHAR(300)",
            "room_type": "VARCHAR(160)",
            "check_in_time": "VARCHAR(30)",
            "check_out_time": "VARCHAR(30)",
            "rate_per_night_pkr": "FLOAT",
            "total_amount_pkr": "FLOAT",
            "booking_reference": "VARCHAR(24)",
            "safepay_tracker": "VARCHAR(128)",
            "transaction_id": "VARCHAR(128)",
            "payment_method": "VARCHAR(80)",
            "status": "VARCHAR(40)",
            "paid_at": "TIMESTAMP WITH TIME ZONE",
            "created_at": "TIMESTAMP WITH TIME ZONE",
            "email_delivery_status": "VARCHAR(20) DEFAULT 'pending'",
            "email_delivery_error": "TEXT",
        },
    }
    with bind.begin() as connection:
        for table_name, columns in additions.items():
            existing_columns = {
                column["name"] for column in inspect(connection).get_columns(table_name)
            }
            for column_name, column_type in columns.items():
                if bind.dialect.name == "postgresql":
                    connection.exec_driver_sql(
                        f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {column_name} {column_type}"
                    )
                elif column_name not in existing_columns:
                    connection.exec_driver_sql(
                        f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_type}"
                    )
                    existing_columns.add(column_name)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    migrate_booking_schema(engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
