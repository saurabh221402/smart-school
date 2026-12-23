-- CreateEnum
CREATE TYPE "TripKind" AS ENUM ('pickup', 'drop');

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "registration" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "driver_name" TEXT,
    "driver_mobile" TEXT,
    "attendant_name" TEXT,
    "attendant_mobile" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_routes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "vehicle_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transport_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_stops" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "pickup_time" TEXT,
    "drop_time" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "distance_km" DECIMAL(6,2) NOT NULL DEFAULT 0,

    CONSTRAINT "route_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_fee_slabs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "max_km" DECIMAL(6,2) NOT NULL,
    "structure_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_fee_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_transport" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "pickup_stop_id" UUID NOT NULL,
    "drop_stop_id" UUID NOT NULL,
    "slab_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "student_transport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trips" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "kind" "TripKind" NOT NULL,
    "date" DATE NOT NULL,
    "started_by" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "last_latitude" DECIMAL(9,6),
    "last_longitude" DECIMAL(9,6),
    "last_seen_at" TIMESTAMPTZ(3),
    "alerted_stop_ids" UUID[] DEFAULT ARRAY[]::UUID[],

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_locations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "speed_kmh" DOUBLE PRECISION,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trip_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boarding_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "by" UUID NOT NULL,

    CONSTRAINT "boarding_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicles_organization_id_idx" ON "vehicles"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_branch_id_registration_key" ON "vehicles"("branch_id", "registration");

-- CreateIndex
CREATE INDEX "transport_routes_organization_id_idx" ON "transport_routes"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_routes_branch_id_name_key" ON "transport_routes"("branch_id", "name");

-- CreateIndex
CREATE INDEX "route_stops_organization_id_idx" ON "route_stops"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_route_id_order_key" ON "route_stops"("route_id", "order");

-- CreateIndex
CREATE INDEX "transport_fee_slabs_organization_id_idx" ON "transport_fee_slabs"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_fee_slabs_academic_year_id_max_km_key" ON "transport_fee_slabs"("academic_year_id", "max_km");

-- CreateIndex
CREATE INDEX "student_transport_organization_id_idx" ON "student_transport"("organization_id");

-- CreateIndex
CREATE INDEX "student_transport_route_id_idx" ON "student_transport"("route_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_transport_academic_year_id_student_id_key" ON "student_transport"("academic_year_id", "student_id");

-- CreateIndex
CREATE INDEX "trips_organization_id_idx" ON "trips"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "trips_route_id_date_kind_key" ON "trips"("route_id", "date", "kind");

-- CreateIndex
CREATE INDEX "trip_locations_organization_id_idx" ON "trip_locations"("organization_id");

-- CreateIndex
CREATE INDEX "trip_locations_trip_id_at_idx" ON "trip_locations"("trip_id", "at");

-- CreateIndex
CREATE INDEX "trip_locations_at_idx" ON "trip_locations"("at");

-- CreateIndex
CREATE INDEX "boarding_events_organization_id_idx" ON "boarding_events"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "boarding_events_trip_id_student_id_kind_key" ON "boarding_events"("trip_id", "student_id", "kind");

-- AddForeignKey
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "transport_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

