import asyncio
import datetime
import json
import random
import time
import os
from typing import Optional
from fastapi import FastAPI, Request, Response, BackgroundTasks, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from aiokafka import AIOKafkaProducer
import httpx

app = FastAPI(title="Business API Service", version="1.0.0")

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Kafka configuration
KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
KAFKA_TOPIC = "api-events"
INSTANCE_ID = os.getenv("INSTANCE_ID", f"api-{random.randint(1, 3)}")

# Global Kafka Producer
producer: Optional[AIOKafkaProducer] = None

# Anomaly simulation state
class AnomalyState:
    def __init__(self):
        self.active = False
        self.type = None # "Latency Spike", "Error Burst", "Traffic Surge"
        self.service = None
        self.end_time = 0.0

anomaly_state = AnomalyState()

# Mappings of endpoints to services and their base characteristics
ENDPOINT_SERVICES = {
    "/users": "user-service",
    "/payments": "payment-service",
    "/products": "inventory-service",
    "/orders": "order-service",
    "/auth/login": "auth-service"
}

BASE_LATENCIES = {
    "user-service": (50, 100),
    "payment-service": (300, 500),
    "inventory-service": (40, 80),
    "order-service": (60, 120),
    "auth-service": (30, 70)
}

# Request model for triggering anomaly manually
class AnomalyRequest(BaseModel):
    type: Optional[str] = None # "Latency Spike", "Error Burst", "Traffic Surge"
    service: Optional[str] = None
    duration: int = 25 # in seconds

async def send_to_kafka(event: dict):
    global producer
    if producer is None:
        return
    try:
        value_json = json.dumps(event).encode("utf-8")
        await producer.send_and_wait(KAFKA_TOPIC, value_json)
    except Exception as e:
        print(f"Error publishing to Kafka: {e}")

@app.on_event("startup")
async def startup_event():
    global producer
    # Wait for Kafka broker to start up
    for i in range(30):
        try:
            producer = AIOKafkaProducer(bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS)
            await producer.start()
            print(f"Connected to Kafka broker at {KAFKA_BOOTSTRAP_SERVERS} successfully!")
            break
        except Exception as e:
            print(f"Waiting for Kafka broker ({i}/30)... {e}")
            await asyncio.sleep(2)
            
    # Start the automated load simulator in the background
    asyncio.create_task(run_load_simulator())

@app.on_event("shutdown")
async def shutdown_event():
    global producer
    if producer:
        await producer.stop()

# Middleware to intercept requests, apply simulator conditions, calculate latency, and log to Kafka
@app.middleware("http")
async def telemetry_middleware(request: Request, call_next):
    path = request.url.path
    
    # We do not instrument health checks or simulation metrics
    if path in ["/health", "/simulate/anomaly", "/metrics"] or path.startswith("/docs") or path.startswith("/openapi"):
        return await call_next(request)

    # Determine which service cluster this endpoint belongs to
    service = "unknown-service"
    for prefix, svc in ENDPOINT_SERVICES.items():
        if path.startswith(prefix):
            service = svc
            break

    # Anomaly effects
    now = time.time()
    is_anomaly_active = anomaly_state.active and now < anomaly_state.end_time
    is_target_service = (anomaly_state.service == service)

    # Determine simulated latency
    min_lat, max_lat = BASE_LATENCIES.get(service, (50, 150))
    simulated_latency = random.uniform(min_lat, max_lat)

    if is_anomaly_active and is_target_service:
        if anomaly_state.type == "Latency Spike":
            # Multiplied by 8x to 12x
            simulated_latency = simulated_latency * random.uniform(8, 12)
        elif anomaly_state.type == "Traffic Surge":
            # Slight performance degradation due to high throughput
            simulated_latency = simulated_latency * random.uniform(1.5, 2.5)

    # Convert to fractional seconds and sleep to simulate latency
    await asyncio.sleep(simulated_latency / 1000.0)

    # Execute handler and measure actual duration
    start_time = time.time()
    
    # Determine if request should fail
    # Default error rate is 8-12% as requested
    base_error_prob = random.uniform(0.08, 0.12)
    
    if is_anomaly_active and is_target_service and anomaly_state.type == "Error Burst":
        # Spikes error rate to 45%
        base_error_prob = 0.45

    should_fail = random.random() < base_error_prob
    
    if should_fail:
        # Generate appropriate simulated error response
        status_code = random.choice([500, 503, 400, 401, 404])
        # We can construct a direct JSON Response representing the error
        response = Response(
            content=json.dumps({"detail": f"Simulated error {status_code} in service {service}"}),
            status_code=status_code,
            media_type="application/json"
        )
    else:
        try:
            response = await call_next(request)
        except Exception as e:
            response = Response(
                content=json.dumps({"detail": f"Internal Server Error: {str(e)}"}),
                status_code=500,
                media_type="application/json"
            )

    duration_ms = int((time.time() - start_time + (simulated_latency / 1000.0)) * 1000)
    is_error = response.status_code >= 400

    # Build telemetry payload
    telemetry = {
        "timestamp": datetime.datetime.utcnow().isoformat() + "Z",
        "endpoint": path,
        "method": request.method,
        "status_code": response.status_code,
        "latency_ms": duration_ms,
        "service": service,
        "instance_id": INSTANCE_ID,
        "error": is_error
    }

    # Publish to Kafka asynchronously via background task
    bg_tasks = BackgroundTasks()
    bg_tasks.add_task(send_to_kafka, telemetry)
    response.background = bg_tasks

    return response

# Simulation Endpoint to trigger anomalies from frontend or curl
@app.post("/simulate/anomaly")
async def trigger_anomaly(req: AnomalyRequest):
    now = time.time()
    
    if req.type is None:
        # Reset anomaly
        anomaly_state.active = False
        anomaly_state.type = None
        anomaly_state.service = None
        anomaly_state.end_time = 0.0
        return {"status": "Anomaly state cleared"}
        
    anomaly_state.active = True
    anomaly_state.type = req.type
    
    # If no service provided, choose a random one (excluding auth-service mostly, or choose from services)
    anomaly_state.service = req.service or random.choice(list(BASE_LATENCIES.keys()))
    anomaly_state.end_time = now + req.duration
    
    print(f"Triggered anomaly: {anomaly_state.type} on {anomaly_state.service} for {req.duration}s")
    return {
        "status": f"Anomaly state set to {anomaly_state.type}",
        "service": anomaly_state.service,
        "duration_seconds": req.duration,
        "ends_at": datetime.datetime.fromtimestamp(anomaly_state.end_time).isoformat()
    }

@app.get("/health")
async def health_check():
    return {"status": "healthy", "instance_id": INSTANCE_ID, "kafka_connected": producer is not None}

# Business API Handlers
@app.get("/users/{user_id}")
async def get_user(user_id: str):
    return {
        "user_id": user_id,
        "name": f"User {user_id}",
        "email": f"user{user_id}@example.com",
        "role": "customer",
        "status": "active"
    }

@app.post("/payments")
async def post_payment():
    tx_id = f"tx_{random.randint(1000000, 9999999)}"
    return {
        "transaction_id": tx_id,
        "amount": round(random.uniform(5.00, 450.00), 2),
        "status": "authorized",
        "timestamp": datetime.datetime.utcnow().isoformat()
    }

@app.get("/products")
async def get_products():
    return [
        {"id": "prod_1", "name": "Cloud Observability Agent", "price": 49.99},
        {"id": "prod_2", "name": "Metrics Database Server", "price": 299.99},
        {"id": "prod_3", "name": "Event Queue Cluster", "price": 149.99}
    ]

@app.get("/orders/{order_id}")
async def get_order(order_id: str):
    return {
        "order_id": order_id,
        "status": "shipped",
        "tracking_number": f"TRK{random.randint(1000000, 9999999)}",
        "products": ["prod_1", "prod_3"]
    }

@app.post("/auth/login")
async def auth_login():
    return {
        "access_token": f"mock_token_{random.randint(100000, 999999)}",
        "token_type": "bearer",
        "expires_in": 3600
    }

# Load Simulator Function
async def run_load_simulator():
    """
    Background worker loop that automatically makes requests to this service
    to generate continuous streams of traffic.
    """
    # Wait for service to warm up
    await asyncio.sleep(5)
    print("Background load generator started!")
    
    async with httpx.AsyncClient() as client:
        while True:
            try:
                # Decide how many requests to fire in this batch
                # If Traffic Surge anomaly is active, make 4x more traffic
                now = time.time()
                is_traffic_surge = (anomaly_state.active and anomaly_state.type == "Traffic Surge" and now < anomaly_state.end_time)
                
                requests_count = random.randint(5, 15) if is_traffic_surge else random.randint(1, 4)
                
                # Pick endpoints to hit
                tasks = []
                for _ in range(requests_count):
                    endpoint_choice = random.choice([
                        ("/users/user_", "GET"),
                        ("/payments", "POST"),
                        ("/products", "GET"),
                        ("/orders/order_", "GET"),
                        ("/auth/login", "POST")
                    ])
                    
                    path_suffix = ""
                    if endpoint_choice[0] == "/users/user_":
                        url = f"http://localhost:8000/users/user_{random.randint(100, 999)}"
                    elif endpoint_choice[0] == "/orders/order_":
                        url = f"http://localhost:8000/orders/order_{random.randint(1000, 9999)}"
                    else:
                        url = f"http://localhost:8000{endpoint_choice[0]}"
                        
                    method = endpoint_choice[1]
                    
                    if method == "GET":
                        tasks.append(client.get(url, timeout=10.0))
                    else:
                        tasks.append(client.post(url, json={}, timeout=10.0))
                
                # Run batch concurrently
                await asyncio.gather(*tasks, return_exceptions=True)
                
            except Exception as e:
                print(f"Load simulator exception: {e}")
                
            # Sleep before next batch: shorter sleep if Traffic Surge is active
            sleep_duration = random.uniform(0.1, 0.4) if is_traffic_surge else random.uniform(0.5, 1.5)
            await asyncio.sleep(sleep_duration)
