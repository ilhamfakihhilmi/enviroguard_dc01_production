# Technical Handover & Next Steps: EnviroGuard DC01

This document provides a comprehensive state-of-the-art summary for the next agent or developer taking over the **EnviroGuard v2.0** production deployment at Gandul DC01.

## 1. Production Context
- **Host**: `10.14.201.66` (VMware VM)
- **Primary IP**: `10.14.201.66/24`
- **Secondary IP (OOB)**: `192.168.3.166/24` & `192.168.3.167/24` (VLAN 3)
- **Stack**: Docker (Telegraf, InfluxDB, Middleware, API Server, Dashboard UI)

## 2. Integrated Features
- **Full Floor Mapping**: 72 Racks (`3.01A` to `3.04R`) + 4 PACs + UPS units are mapped to their respective SNMP endpoints in `telemetry/lookup.csv`.
- **Multi-Vendor SNMP**: `telemetry/telegraf.conf` now contains dual-profiles for **APC/Schneider** and **Legrand (C13 32A)** PDUs.
- **Digital Twin Simulation (v3)**: A high-fidelity simulation daemon (`/tmp/injector_final.py`) is currently writing real-time metrics for all 80+ IDs to InfluxDB to maintain dashboard visibility during the network isolation phase.

## 3. Active Blockers (Urgent)
> [!WARNING]
> **Network Isolation**: The VM currently cannot reach the Smart PDU segment `192.168.3.x`. `ping` returns `Destination Host Unreachable`.
> - **Cause Identified**: vSwitch/Port Group isolation in VMware.
> - **Current Attempt**: We have implemented a VLAN 3 sub-interface (`ens192.3`), but it also remains isolated.

## 4. Next Steps for Succeeding Agent

### Phase A: Connectivity Resolution
1.  **OOB Network Verification**: Coordinate with the network team to ensure the VM's switchport allows **Untagged** or **Tagged (VLAN 3)** traffic to the Smart PDU segment.
2.  **Ping Test**: The goal is a successful `ping -c 4 192.168.3.43` (Legrand PDU).

### Phase B: Transition to Real Data
1.  **Stop Simulation**: `pkill -f injector_final`.
2.  **Verify Telegraf Handshake**: Check `docker logs enviroguard-telegraf` to ensure SNMP polling from physical devices is successful.
3.  **Data Validation**: Compare real PDU display values with Dashboard values for rack `3.01D`.

### Phase C: UI & Layout Optimization
- **Heatmap Scaling**: Adjust CSS/JS to better handle the 72-rack grid on different screen sizes.
- **Alert Thresholds**: Fine-tune the ASHRAE temperature thresholds in `telemetry/middleware.py`.

## 5. Vital Credentials
- **Username**: `icon`
- **Password**: `icon@2026!`
- **InfluxDB Token**: `my-super-secret-token`
- **SNMP Community**: `public` (Default-RO)
