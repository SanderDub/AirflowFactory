# AirflowFactory

Pipelines bouwen door blokjes te slepen en te verbinden, zoals in Azure Data
Factory. Onder de motorkap ontstaan gewone Apache Airflow-DAGs (Airflow 3).

```
canvas (React Flow, Fluent UI) ──JSON-spec──▶ FastAPI ──valideren + genereren──▶ dags/<id>.py ──▶ Airflow
```

- **De JSON-spec is de bron**, de DAG is het resultaat. Specs staan als losse
  bestanden in `data/pipelines` en zijn goed in Git te beheren.
- **Geen lock-in**: een DAG importeert alleen Airflow en zijn providers en
  blijft dus werken zonder deze app.
- **Concept en publiceren zijn gescheiden**: een onaf concept kun je opslaan;
  alleen een geldige pipeline komt in de DAGs-map.
- Bestanden in de DAGs-map die niet door deze app zijn gemaakt, worden nooit
  overschreven of verwijderd.

## Demo

De demo op GitHub Pages is dezelfde editor, volledig in de browser: de
Python-code uit `backend/airflowfactory` valideert en genereert er via Pyodide,
dus de download is exact wat de server zou publiceren. Er wordt niets verstuurd;
opgeslagen pipelines blijven in de browser.

De workflow `.github/workflows/demo.yml` publiceert de demo. Eenmalig instellen:
**Settings > Pages > Source: GitHub Actions**. Lokaal bouwen (met de backend
geïnstalleerd):

```bash
cd frontend && npm ci && python demo/prepare.py && npm run build:demo && npx vite preview --mode demo --outDir dist-demo
```

## Starten

```bash
docker compose up --build
```

De editor staat op <http://localhost:8000>, Airflow op <http://localhost:8080>.
Een nieuwe DAG staat in Airflow standaard op pauze. Notebooks zet je in
`data/notebooks`; de Airflow-gebruiker (uid 50000) moet daar kunnen schrijven
voor de uitvoer.

Zonder Docker, in twee terminals:

```bash
cd backend && pip install -e '.[dev]' && cd .. && uvicorn --factory airflowfactory.app:from_env --reload
```

```bash
cd frontend && npm ci && npm run dev
```

| Variabele | Standaard | |
|---|---|---|
| `AIRFLOWFACTORY_PIPELINES_DIR` | `data/pipelines` | JSON-specs |
| `AIRFLOWFACTORY_DAGS_DIR` | `data/dags` | De DAGs-map die Airflow leest |
| `AIRFLOWFACTORY_STATIC_DIR` | `frontend/dist` | Gebouwde frontend |

## Begrippen

| Data Factory | Hier | Airflow |
|---|---|---|
| Pipeline | Pipeline | DAG |
| Activity | Activiteit | Task / operator |
| Linked service | Connectie-ID | Connection |
| Trigger | Planning | `schedule` |
| Dynamic content | Dynamische inhoud | Jinja-template |
| Deactivated | Gedeactiveerd | `EmptyOperator` |
| Upon success / failure / completion | Groen vinkje / rood kruis / blauwe pijl | `all_success` / `all_failed` / `all_done` |

Airflow kent één trigger rule per taak. Alle verbindingen naar dezelfde
activiteit moeten daarom dezelfde voorwaarde hebben; de editor controleert dat.

Activiteiten: notebook (Papermill), SQL, dbt, Python, shell, pipeline uitvoeren,
HTTP en wachten. **Een type toevoegen** doe je met één `ActivityType` in
`backend/airflowfactory/catalog.py`; palet, formulier, validatie en
codegeneratie volgen daaruit.

## Beveiliging

De app heeft nog **geen login**. Wie erbij kan, kan code laten uitvoeren op de
Airflow-workers. Zet hem alleen achter een proxy met SSO (bijv. Keycloak met
oauth2-proxy). Wachtwoorden horen in Airflow-connecties, niet in een pipeline:
specs en DAGs zijn leesbare tekst.

## Testen

```bash
cd backend && pip install -e '.[dev,airflow]' && pytest
```

`tests/test_airflow.py` laadt alle activiteittypen in een echte Airflow en voert
een pipeline met SQL, een notebook en alle drie de voorwaarden uit. Zonder
Airflow wordt dat deel overgeslagen.

## Nog niet aanwezig

- De voorwaarde "Upon skip": Airflow markeert taken na een fout als
  `upstream_failed` in plaats van overgeslagen, dus dat zou anders werken
- Getypeerde dynamische inhoud: een parameter met `{{ ... }}` komt als tekst aan
- Containers zoals ForEach (Airflow: dynamic task mapping), If en Until
- Runs starten en volgen vanuit de editor (via de Airflow REST API)
- Login en rollen, publiceren via een Git-pull-request
- Bescherming tegen twee mensen die tegelijk dezelfde pipeline bewerken: de
  laatste opslag wint
