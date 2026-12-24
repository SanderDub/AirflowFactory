# Airflow plus the providers the activity catalog uses. Add database providers
# (Postgres, Trino, ...) and dbt here as your platform needs them.
FROM apache/airflow:3.4.1
RUN pip install --no-cache-dir \
    "apache-airflow==${AIRFLOW_VERSION}" \
    apache-airflow-providers-common-sql \
    apache-airflow-providers-http \
    apache-airflow-providers-papermill \
    apache-airflow-providers-postgres \
    ipykernel
