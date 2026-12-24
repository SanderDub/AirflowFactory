FROM node:22-slim AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
COPY backend/ ./backend/
RUN pip install --no-cache-dir ./backend
COPY --from=frontend /src/dist ./static
ENV AIRFLOWFACTORY_STATIC_DIR=/app/static \
    AIRFLOWFACTORY_PIPELINES_DIR=/data/pipelines \
    AIRFLOWFACTORY_DAGS_DIR=/data/dags
EXPOSE 8000
CMD ["uvicorn", "--factory", "airflowfactory.app:from_env", "--host", "0.0.0.0", "--port", "8000"]
