# AirflowFactory

Pipelines bouwen door blokjes te slepen en te verbinden, zoals in Azure Data
Factory. Onder de motorkap ontstaan gewone Apache Airflow-DAGs (Airflow 3.3 of
nieuwer; getest op 3.3.2 en 3.4.1).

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
| `AIRFLOWFACTORY_AIRFLOW_URL` | – | Airflow, voor Uitvoeren en Monitoren; leeg = die knoppen staan uit |
| `AIRFLOWFACTORY_AIRFLOW_USERNAME` / `_PASSWORD` | – | Airflow-account voor de REST API |
| `AIRFLOWFACTORY_AIRFLOW_PUBLIC_URL` | gelijk aan de URL | Adres van Airflow voor links in de browser |

## Uitvoeren en monitoren

Uitvoeren slaat op, publiceert, wacht tot Airflow precies deze versie van de DAG
heeft ingelezen en start dan een run. Het tabblad Uitvoer en de blokjes tonen de
voortgang; Monitoren toont alle runs, met logboek, annuleren en opnieuw vanaf de
mislukte activiteit. Hoe snel Airflow een nieuwe DAG ziet, bepaalt
`[dag_processor] refresh_interval` (standaard 5 minuten, in `compose.yaml` 10
seconden). Uitvoeren haalt de DAG van pauze, dus een ingestelde planning wordt
dan ook actief.

Airflow neemt een wijziging hooguit eens per `[core]
min_serialized_dag_update_interval` over (standaard 30 seconden, in
`compose.yaml` direct). Uitvoeren wacht daarop, zodat nooit een oude versie
draait.

### Connecties en uitvoer

Connecties beheer je in Airflow. De editor toont alleen naam, type en
beschrijving; inloggegevens komen niet in deze app. Connecties uit
omgevingsvariabelen of een kluis staan niet in de lijst, maar kun je wel typen.

Lookup, Web, Python en Shell geven hun resultaat door, SQL als je dat aanzet. Per
activiteit zie je bij een run de **Invoer** en **Uitvoer**. Na een eerste run kun
je bij *Dynamische inhoud toevoegen* ook losse velden aanklikken, bijvoorbeeld
`{{ item['naam'] }}` in een ForEach over een Lookup. JSON van Web is meteen
bruikbaar als waarde.

Parameters van een notebook of aangeroepen pipeline krijgen het type dat je
kiest, ook met een expressie: een `Int` komt aan als getal, een `Array` als
lijst. Past de waarde niet, dan mislukt de activiteit met een duidelijke melding.

Uitvoer staat in de database van Airflow en is bedoeld voor kleine resultaten.
Lookup geeft maximaal 5000 rijen; een ForEach gaat standaard tot 1024 items
(`[core] max_map_length`).

De demo heeft geen Airflow en **simuleert** runs met dezelfde regels voor
volgorde en voorwaarden.

## Begrippen

| Data Factory | Hier | Airflow |
|---|---|---|
| Pipeline | Pipeline | DAG |
| Activity | Activiteit | Task / operator |
| Linked service | Connectie-ID | Connection |
| Trigger | Planning | `schedule` |
| Dynamic content | Dynamische inhoud | Jinja-template |
| Deactivated | Gedeactiveerd | `EmptyOperator` |
| Upon success / failure / completion | Groen vinkje / rood kruis / blauwe pijl | `all_success` / `all_failed` / `none_skipped` |
| ForEach | ForEach, met `{{ item }}` | Mapped task group |
| If Condition | If-voorwaarde | `BranchPythonOperator` in combinatie met een samenvoegtaak |
| Switch | Switch; vergelijkt als tekst | Idem, met een tak per case |
| Filter, Set variable | Filter, Variabele | `PythonOperator` |
| Fail | Fail | `PythonOperator` met `AirflowFailException` (geen nieuwe pogingen) |

Airflow kent één trigger rule per taak. Alle verbindingen naar dezelfde
activiteit moeten daarom dezelfde voorwaarde hebben; de editor controleert dat.

Activiteiten: notebook (Papermill), SQL, Lookup, dbt, Python, shell, pipeline uitvoeren,
HTTP, wachten, Variabele, Fail, ForEach, If, Switch en Filter. **Een type toevoegen** doe je met één `ActivityType` in
`backend/airflowfactory/catalog.py`; palet, formulier, validatie en
codegeneratie volgen daaruit.

## Beveiliging

De app heeft nog **geen login**. Wie erbij kan, kan code laten uitvoeren op de
Airflow-workers en runs starten met het gekoppelde Airflow-account. Zet hem alleen achter een proxy met SSO (bijv. Keycloak met
oauth2-proxy). Wachtwoorden horen in Airflow-connecties, niet in een pipeline:
specs en DAGs zijn leesbare tekst.

## Testen

```bash
cd backend && pip install -e '.[dev,airflow]' && pytest
```

`tests/test_airflow.py` laadt alle activiteittypen in een echte Airflow en voert
een pipeline met SQL, een notebook en alle drie de voorwaarden uit. Zonder
Airflow wordt dat deel overgeslagen. GitHub draait het op 3.3.2
(de nieuwste in Stackable, release 26.11) en 3.4.1.

Airflow 3.2 wordt niet ondersteund: een activiteit na een If of Switch binnen een
ForEach wordt daar overgeslagen, terwijl de run als geslaagd eindigt.

Vóór Airflow 3.4 voert een branch-operator binnen een ForEach alle takken uit. Een
If of Switch krijgt daar daarom per tak een extra taak (`<naam>__branch_1`), die de
tak overslaat als hij niet gekozen is. Met de Kubernetes-executor is dat een extra pod.

## Nog niet aanwezig

- De voorwaarde "Upon skip": Airflow markeert taken na een fout als
  `upstream_failed` in plaats van overgeslagen, dus dat zou anders werken
- Copy data: gebruik een notebook, Python of SQL. Een eigen kopieerblok zou voor
  elke combinatie van bron en doel een connector vragen die iemand moet onderhouden
- Uitvoer van een notebook doorgeven
- Until: Airflow kent geen lussen
- Een variabele die later in de run een andere waarde krijgt: Variabele berekent één
  waarde en verandert daarna niet meer
- Goedkeuring door een persoon: heeft pas zin als de app een login heeft
- Een ForEach begrenst het aantal tegelijk per activiteit, niet per hele iteratie;
  "sequentieel" is daardoor minder strikt dan in Data Factory en de volgorde staat
  niet vast
- Login en rollen, publiceren via een Git-pull-request
- Bescherming tegen twee mensen die tegelijk dezelfde pipeline bewerken: de
  laatste opslag wint
