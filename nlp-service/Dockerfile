FROM python:3.11-slim

WORKDIR /app

# System deps for tokenizers / torch
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# Python dependencies (cached layer)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY config.py .
COPY src/ ./src/

# Persistent model cache mount point
RUN mkdir -p /app/model_cache && chmod 777 /app/model_cache

# Non-root user
RUN useradd -r -s /bin/false nlpuser
USER nlpuser

ENV PYTHONPATH=/app
ENV TRANSFORMERS_CACHE=/app/model_cache
ENV HF_HOME=/app/model_cache

CMD ["python", "-m", "src.main"]
