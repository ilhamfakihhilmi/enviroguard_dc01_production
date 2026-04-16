import os
import re
import docker
from flask import Flask, jsonify, request
from influxdb_client import InfluxDBClient

app = Flask(__name__)

INFLUX_URL = os.getenv("INFLUX_URL", "http://enviroguard-influxdb:8086")
INFLUX_TOKEN = os.getenv("INFLUX_TOKEN", "my-super-secret-token")
INFLUX_ORG = os.getenv("INFLUX_ORG", "enviroguard")
ENRICHED_BUCKET = os.getenv("ENRICHED_BUCKET", "datacenter_environment")

TELEGRAF_CONF_PATH = "/app/config/telegraf.conf"

try:
    client = InfluxDBClient(url=INFLUX_URL, token=INFLUX_TOKEN, org=INFLUX_ORG)
    query_api = client.query_api()
except Exception as e:
    print(f"InfluxDB Connection warning: {e}")

@app.route('/api/telemetry')
def get_telemetry():
    # 100% REAL DATA QUERY - NO MOCKS
    query = f'''
    from(bucket: "{ENRICHED_BUCKET}")
      |> range(start: -5m)
      |> filter(fn: (r) => r._measurement == "rack_environment" or r._measurement == "pac_status")
      |> last()
    '''
    
    racks = {}
    pacs = {}
    
    try:
        tables = query_api.query(query)
        for table in tables:
            for record in table.records:
                meas = record.get_measurement()
                field = record.get_field()
                value = record.get_value()
                
                if meas == "rack_environment":
                    rid = record.values.get("rack_id")
                    if rid not in racks:
                        racks[rid] = {"id": rid, "heat": 0, "power": 0, "airflow": 0, "dewPoint": 0, "current": 0}
                    racks[rid][field] = value
                elif meas == "pac_status":
                    pid = record.values.get("pac_id")
                    if pid not in pacs:
                        pacs[pid] = {"id": pid, "supply": 0, "return": 0, "speed": 0, "output": 0}
                    pacs[pid][field] = value
    except Exception as e:
        print(f"Query error: {e}")
        pass
                
    return jsonify({
        "status": "LIVE",
        "racks": list(racks.values()),
        "pacs": list(pacs.values())
    })

@app.route('/api/settings/telegraf', methods=['GET'])
def get_telegraf_settings():
    try:
        with open(TELEGRAF_CONF_PATH, 'r') as f:
            content = f.read()
            
        community_match = re.search(r'community\s*=\s*"([^"]+)"', content)
        community = community_match.group(1) if community_match else "public"
        
        # Read from lookup.csv for exact mapping
        pdu_mapping = {}
        pac_mapping = {}
        ups_mapping = {}
        try:
            import csv
            with open("/app/lookup.csv", "r", newline="", encoding="utf-8") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    ip = row.get("sensor_id", "").strip()
                    elem_id = row.get("svg_element_id", "").strip()
                    device_type = row.get("device_type", "").strip()
                    if device_type == "pdu" and ip and elem_id:
                        pdu_mapping[elem_id] = ip
                    elif device_type == "pac" and ip and elem_id:
                        pac_mapping[elem_id] = ip
                    elif device_type == "ups" and ip and elem_id:
                        ups_mapping[elem_id] = ip
        except Exception as csv_err:
            print("Warning reading lookup.csv:", csv_err)
                    
        return jsonify({
            "status": "success",
            "snmp_community": community,
            "pdu_mapping": pdu_mapping,
            "pac_mapping": pac_mapping,
            "ups_mapping": ups_mapping
        })
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@app.route('/api/settings/telegraf', methods=['POST'])
def set_telegraf_settings():
    try:
        data = request.json
        new_community = data.get('snmp_community', 'public')
        pdu_mapping = data.get('pdu_mapping', {})
        pac_mapping = data.get('pac_mapping', {})
        ups_mapping = data.get('ups_mapping', {})
        
        with open(TELEGRAF_CONF_PATH, 'r') as f:
            content = f.read()
            
        # Update community string
        content = re.sub(r'community\s*=\s*"[^"]+"', f'community = "{new_community}"', content)
        
        # Build PDU agents block
        pdu_ips = list(pdu_mapping.values())
        agents_arr = "agents = [\n"
        for ip in pdu_ips:
            if ip.strip():
                agents_arr += f'    "udp://{ip.strip()}:161",\n'
        agents_arr += "  ]"
        
        # Replace PDU agents
        content = re.sub(r'(name\s*=\s*"env_sensors".*?)agents\s*=\s*\[.*?\]', r'\1' + agents_arr, content, flags=re.DOTALL)
        content = re.sub(r'(name\s*=\s*"power_meters".*?)agents\s*=\s*\[.*?\]', r'\1' + agents_arr, content, flags=re.DOTALL)
        
        # Build PAC agents block
        pac_ips = list(pac_mapping.values())
        pac_agents_arr = "agents = [\n"
        for ip in pac_ips:
            if ip.strip():
                pac_agents_arr += f'    "udp://{ip.strip()}:161",\n'
        pac_agents_arr += "  ]"
        
        # Replace PAC agents block
        content = re.sub(r'# INJECT_PAC_AGENTS_HERE\n\s*agents\s*=\s*\[.*?\]', f'# INJECT_PAC_AGENTS_HERE\n  {pac_agents_arr}', content, flags=re.DOTALL)

        # Build UPS agents block
        ups_ips = list(ups_mapping.values())
        ups_agents_arr = "agents = [\n"
        for ip in ups_ips:
            if ip.strip():
                ups_agents_arr += f'    "udp://{ip.strip()}:161",\n'
        ups_agents_arr += "  ]"

        # Replace UPS agents block
        content = re.sub(r'# INJECT_UPS_AGENTS_HERE\n\s*agents\s*=\s*\[.*?\]', f'# INJECT_UPS_AGENTS_HERE\n  {ups_agents_arr}', content, flags=re.DOTALL)
        
        with open(TELEGRAF_CONF_PATH, 'w') as f:
            f.write(content)
            
        # --- REGENERATE lookup.csv ---
        csv_path = "/app/lookup.csv"
        with open(csv_path, 'w') as f:
            f.write("sensor_id,sensor_name,device_type,coord_x,coord_y,rack_elevation,zone,aisle,row,rack_number,svg_element_id\n")
            
            for rack_id, ip in pdu_mapping.items():
                ip = ip.strip()
                f.write(f"{ip},PDU-{rack_id},pdu,0,0,rack_pdu,ZONE-X,unknown,X,00,{rack_id}\n")
                
            for pac_id, ip in pac_mapping.items():
                ip = ip.strip()
                f.write(f"{ip},PAC-{pac_id},pac,0,0,floor,ZONE-X,unknown,X,00,{pac_id}\n")

            for ups_id, ip in ups_mapping.items():
                ip = ip.strip()
                f.write(f"{ip},UPS-{ups_id},ups,0,0,floor,ZONE-X,unknown,X,00,{ups_id}\n")
                
        # Restart containers
        try:
            client = docker.from_env()
            client.containers.get('enviroguard-telegraf').restart()
            client.containers.get('enviroguard-middleware').restart()
        except Exception as docker_err:
            print("Docker API Error:", docker_err)
        
        return jsonify({"status": "success", "message": "Telegraf & Middleware updated and restarted."})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)
