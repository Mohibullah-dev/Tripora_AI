from datetime import date, datetime, timezone

from sqlalchemy import CheckConstraint, Date as SQLDate, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    username: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    trips: Mapped[list["Trip"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    photos: Mapped[list["TripPhoto"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    bus_bookings: Mapped[list["BusBooking"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    hotel_bookings: Mapped[list["HotelBooking"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    transport_bookings: Mapped[list["TransportBooking"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class Trip(Base):
    __tablename__ = "trips"
    __table_args__ = (CheckConstraint("status IN ('Planned', 'Booked')", name="ck_trips_status"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    destination: Mapped[str] = mapped_column(String(180))
    days: Mapped[int] = mapped_column(Integer)
    travelers: Mapped[int] = mapped_column(Integer)
    budget_pkr: Mapped[int] = mapped_column(Integer, default=0)
    itinerary_json: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="Planned")
    booking_ref: Mapped[str | None] = mapped_column(String(24), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    user: Mapped[User] = relationship(back_populates="trips")
    photos: Mapped[list["TripPhoto"]] = relationship(back_populates="trip")


class TripPhoto(Base):
    __tablename__ = "trip_photos"
    __table_args__ = (CheckConstraint("source_type IN ('auto', 'manual')", name="ck_trip_photos_source_type"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    trip_id: Mapped[int | None] = mapped_column(ForeignKey("trips.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(180))
    image_url: Mapped[str] = mapped_column(Text)
    source_type: Mapped[str] = mapped_column(String(20), default="manual")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    user: Mapped[User] = relationship(back_populates="photos")
    trip: Mapped[Trip | None] = relationship(back_populates="photos")


class BusBooking(Base):
    __tablename__ = "bus_bookings"
    __table_args__ = (
        CheckConstraint("seats BETWEEN 1 AND 30", name="ck_bus_bookings_seats"),
        CheckConstraint("fare_per_seat_pkr > 0", name="ck_bus_bookings_fare"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    operator: Mapped[str] = mapped_column(String(100))
    route: Mapped[str] = mapped_column(String(255))
    travel_date: Mapped[date] = mapped_column(SQLDate)
    seats: Mapped[int] = mapped_column(Integer)
    bus_class: Mapped[str | None] = mapped_column(String(160), nullable=True)
    seat_numbers: Mapped[str | None] = mapped_column(String(300), nullable=True)
    terminal_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    reporting_time: Mapped[str | None] = mapped_column(String(80), nullable=True)
    departure_time: Mapped[str | None] = mapped_column(String(80), nullable=True)
    arrival_time: Mapped[str | None] = mapped_column(String(100), nullable=True)
    fare_per_seat_pkr: Mapped[float] = mapped_column(Float)
    total_fare_pkr: Mapped[float] = mapped_column(Float)
    booking_reference: Mapped[str] = mapped_column(String(24), unique=True, index=True)
    safepay_tracker: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    transaction_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="Reserved / Ready to Pay")
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    email_delivery_status: Mapped[str] = mapped_column(String(20), default="pending")
    email_delivery_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    user: Mapped[User] = relationship(back_populates="bus_bookings")


class HotelBooking(Base):
    __tablename__ = "hotel_bookings"
    __table_args__ = (
        CheckConstraint("nights BETWEEN 1 AND 30", name="ck_hotel_bookings_nights"),
        CheckConstraint("rooms BETWEEN 1 AND 10", name="ck_hotel_bookings_rooms"),
        CheckConstraint("guests BETWEEN 1 AND 30", name="ck_hotel_bookings_guests"),
        CheckConstraint("rate_per_night_pkr > 0", name="ck_hotel_bookings_rate"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    hotel_name: Mapped[str] = mapped_column(String(180))
    city: Mapped[str] = mapped_column(String(120))
    hotel_address: Mapped[str] = mapped_column(Text)
    check_in_date: Mapped[date] = mapped_column(SQLDate)
    nights: Mapped[int] = mapped_column(Integer)
    rooms: Mapped[int] = mapped_column(Integer)
    guests: Mapped[int] = mapped_column(Integer)
    room_numbers: Mapped[str | None] = mapped_column(String(300), nullable=True)
    room_type: Mapped[str] = mapped_column(String(160))
    check_in_time: Mapped[str | None] = mapped_column(String(30), nullable=True)
    check_out_time: Mapped[str | None] = mapped_column(String(30), nullable=True)
    rate_per_night_pkr: Mapped[float] = mapped_column(Float)
    total_amount_pkr: Mapped[float] = mapped_column(Float)
    booking_reference: Mapped[str] = mapped_column(String(24), unique=True, index=True)
    safepay_tracker: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    transaction_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="Reserved / Ready to Pay")
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    email_delivery_status: Mapped[str] = mapped_column(String(20), default="pending")
    email_delivery_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    user: Mapped[User] = relationship(back_populates="hotel_bookings")


class TransportBooking(Base):
    __tablename__ = "transport_bookings"
    __table_args__ = (
        CheckConstraint("mode IN ('train', 'airplane')", name="ck_transport_bookings_mode"),
        CheckConstraint("travelers BETWEEN 1 AND 30", name="ck_transport_bookings_travelers"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    mode: Mapped[str] = mapped_column(String(20))
    operator: Mapped[str] = mapped_column(String(120))
    route: Mapped[str] = mapped_column(String(255))
    travel_date: Mapped[date] = mapped_column(SQLDate)
    travelers: Mapped[int] = mapped_column(Integer)
    total_fare_pkr: Mapped[float | None] = mapped_column(Float, nullable=True)
    booking_reference: Mapped[str] = mapped_column(String(24), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(80), default="Tripora voucher · Not operator-confirmed")
    email_delivery_status: Mapped[str] = mapped_column(String(20), default="pending")
    email_delivery_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    user: Mapped[User] = relationship(back_populates="transport_bookings")
