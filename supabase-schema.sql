-- MotorGuard Supabase Database Schema
-- Run this in Supabase SQL Editor (Project → SQL Editor → New Query)

-- ============================================================================
-- Enable UUID extension
-- ============================================================================
create extension if not exists "uuid-ossp";

-- ============================================================================
-- devices table
-- ============================================================================
create table if not exists devices (
    id uuid primary key default uuid_generate_v4(),
    device_name text not null,
    device_identifier text not null unique,
    status text not null default 'OFFLINE' check (status in ('ONLINE', 'OFFLINE')),
    firmware_version text,
    last_seen timestamptz,
    wifi_rssi integer,
    motor_name text,
    source text not null default 'HARDWARE' check (source in ('HARDWARE', 'SIMULATED')),
    device_secret text,
    secret_rotated_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Indexes for devices
create index if not exists idx_devices_device_identifier on devices(device_identifier);
create index if not exists idx_devices_status on devices(status);
create index if not exists idx_devices_source on devices(source);

-- RLS Policies for devices
alter table devices enable row level security;

create policy "Users can view devices" on devices
    for select using ((select auth.jwt() ->> 'role') = 'authenticated');

create policy "Admins can insert devices" on devices
    for insert to authenticated
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can update devices" on devices
    for update to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN')
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can delete devices" on devices
    for delete to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

-- ============================================================================
-- vibration_readings table
-- ============================================================================
create table if not exists vibration_readings (
    id bigserial primary key,
    device_id uuid not null references devices(id) on delete cascade,
    device_identifier text not null,
    raw_adc integer,
    vibration_value numeric not null default 0,
    warning_threshold numeric not null default 1800,
    fault_threshold numeric not null default 2800,
    warning_state boolean not null default false,
    fault_state boolean not null default false,
    motor_status text,
    condition text not null default 'NORMAL' check (condition in ('NORMAL', 'WARNING', 'CRITICAL', 'UNKNOWN')),
    source text not null default 'HARDWARE' check (source in ('HARDWARE', 'SIMULATED')),
    timestamp timestamptz not null default now()
);

-- Indexes for vibration_readings
create index if not exists idx_vibration_readings_device_id on vibration_readings(device_id);
create index if not exists idx_vibration_readings_timestamp on vibration_readings(timestamp desc);
create index if not exists idx_vibration_readings_source on vibration_readings(source);

-- RLS Policies for vibration_readings
alter table vibration_readings enable row level security;

create policy "Users can view readings" on vibration_readings
    for select using ((select auth.jwt() ->> 'role') = 'authenticated');

create policy "System can insert readings" on vibration_readings
    for insert with check (true); -- Allow inserts from ESP32/simulation

-- ============================================================================
-- motor_events table
-- ============================================================================
create table if not exists motor_events (
    id bigserial primary key,
    device_id uuid not null references devices(id) on delete cascade,
    device_identifier text not null,
    event_type text not null check (event_type in ('WARNING', 'CRITICAL', 'RECOVERY', 'DEVICE_OFFLINE', 'DEVICE_RECONNECTED')),
    severity text not null check (severity in ('INFO', 'WARNING', 'CRITICAL')),
    description text,
    vibration_value numeric,
    threshold_value numeric,
    status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
    started_at timestamptz not null default now(),
    resolved_at timestamptz,
    acknowledged_at timestamptz,
    acknowledged_by uuid references auth.users(id),
    source text not null default 'HARDWARE' check (source in ('HARDWARE', 'SIMULATED')),
    raw_adc integer,
    warning_threshold numeric,
    fault_threshold numeric,
    warning_state boolean,
    fault_state boolean,
    motor_status text,
    condition text check (condition in ('NORMAL', 'WARNING', 'CRITICAL', 'UNKNOWN')),
    timestamp timestamptz
);

-- Indexes for motor_events
create index if not exists idx_motor_events_device_id on motor_events(device_id);
create index if not exists idx_motor_events_started_at on motor_events(started_at desc);
create index if not exists idx_motor_events_status on motor_events(status);
create index if not exists idx_motor_events_event_type on motor_events(event_type);
create index if not exists idx_motor_events_severity on motor_events(severity);
create index if not exists idx_motor_events_source on motor_events(source);

-- RLS Policies for motor_events
alter table motor_events enable row level security;

create policy "Users can view events" on motor_events
    for select using ((select auth.jwt() ->> 'role') = 'authenticated');

create policy "Users can acknowledge events" on motor_events
    for update to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated')
    with check (status in ('ACKNOWLEDGED', 'RESOLVED'));

create policy "System can insert events" on motor_events
    for insert with check (true); -- Allow inserts from ESP32/simulation

-- ============================================================================
-- telegram_logs table
-- ============================================================================
create table if not exists telegram_logs (
    id bigserial primary key,
    device_id uuid references devices(id) on delete set null,
    device_identifier text not null,
    event_id bigint references motor_events(id) on delete set null,
    notification_type text not null check (notification_type in ('WARNING', 'CRITICAL', 'RECOVERY', 'DEVICE_OFFLINE', 'TEST')),
    message text not null,
    recipient text not null,
    delivery_status text not null default 'PENDING' check (delivery_status in ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
    error_message text,
    attempts integer not null default 0,
    sent_at timestamptz,
    created_at timestamptz not null default now(),
    source text not null default 'HARDWARE' check (source in ('HARDWARE', 'SIMULATED'))
);

-- Indexes for telegram_logs
create index if not exists idx_telegram_logs_device_id on telegram_logs(device_id);
create index if not exists idx_telegram_logs_created_at on telegram_logs(created_at desc);
create index if not exists idx_telegram_logs_delivery_status on telegram_logs(delivery_status);
create index if not exists idx_telegram_logs_notification_type on telegram_logs(notification_type);

-- RLS Policies for telegram_logs
alter table telegram_logs enable row level security;

create policy "Users can view telegram logs" on telegram_logs
    for select using ((select auth.jwt() ->> 'role') = 'authenticated');

create policy "System can insert telegram logs" on telegram_logs
    for insert with check (true); -- Allow inserts from backend

create policy "Users can update telegram logs" on telegram_logs
    for update using ((select auth.jwt() ->> 'role') = 'authenticated');

-- ============================================================================
-- system_settings table
-- ============================================================================
create table if not exists system_settings (
    setting_key text primary key,
    setting_value jsonb not null,
    updated_at timestamptz not null default now()
);

-- Insert default settings
insert into system_settings (setting_key, setting_value) values
    ('warningThreshold', '1800'::jsonb),
    ('faultThreshold', '2800'::jsonb),
    ('recoveryThreshold', '1700'::jsonb),
    ('telemetryIntervalMs', '5000'::jsonb),
    ('simulationIntervalMs', '2000'::jsonb),
    ('offlineTimeoutSeconds', '30'::jsonb),
    ('telegramEnabled', 'false'::jsonb),
    ('telegramCooldownSeconds', '300'::jsonb),
    ('telegramNotifyRecovery', 'true'::jsonb),
    ('telegramNotifyDeviceOffline', 'true'::jsonb),
    ('telegramNotifySimulated', 'false'::jsonb),
    ('simulationEnabled', 'false'::jsonb),
    ('dataMode', '"REALTIME"'::jsonb),
    ('retentionDays', '30'::jsonb),
    ('telegramBotToken', '""'::jsonb),
    ('telegramChatId', '""'::jsonb)
on conflict (setting_key) do nothing;

-- RLS Policies for system_settings
alter table system_settings enable row level security;

create policy "Users can view settings" on system_settings
    for select using ((select auth.jwt() ->> 'role') = 'authenticated');

create policy "Admins can insert settings" on system_settings
    for insert to authenticated
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can update settings" on system_settings
    for update to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN')
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can delete settings" on system_settings
    for delete to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

-- ============================================================================
-- Updated_at trigger function
-- ============================================================================
create or replace function update_updated_at_column()
returns trigger language plpgsql as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

-- Apply updated_at triggers
create trigger update_devices_updated_at
    before update on devices
    for each row execute function update_updated_at_column();

create trigger update_system_settings_updated_at
    before update on system_settings
    for each row execute function update_updated_at_column();

-- ============================================================================
-- Realtime publication (for Supabase Realtime)
-- ============================================================================
alter publication supabase_realtime add table devices;
alter publication supabase_realtime add table vibration_readings;
alter publication supabase_realtime add table motor_events;
alter publication supabase_realtime add table telegram_logs;
alter publication supabase_realtime add table system_settings;

-- ============================================================================
-- Verify tables created
-- ============================================================================
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('devices', 'vibration_readings', 'motor_events', 'telegram_logs', 'system_settings')
order by table_name, ordinal_position;