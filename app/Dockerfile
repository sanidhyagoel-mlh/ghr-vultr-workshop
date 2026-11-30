FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN useradd --system --no-create-home aqueduct
USER aqueduct

EXPOSE 8000
# One worker on purpose: the login lockout counters live in this process.
# Threads give us concurrency; nginx serves all static files itself.
CMD ["gunicorn", "--workers", "1", "--threads", "16", "--timeout", "30", "--bind", "0.0.0.0:8000", "app:app"]
