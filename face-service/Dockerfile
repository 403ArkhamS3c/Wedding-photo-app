# Face-service (FastAPI + DeepFace) untuk di-hosting di Render.
# Python 3.14 dipakai agar sama persis dengan venv lokal yang sudah teruji.
FROM python:3.14-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py warmup.py ./

# Pra-unduh bobot wajah saat build — permintaan pertama jadi cepat
RUN python warmup.py

EXPOSE 8000

# Render memberi variabel PORT; jatuh ke 8000 bila tidak ada (uji lokal)
CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT:-8000}"]
