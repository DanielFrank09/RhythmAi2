# Deploying this repo to Google Cloud (recommended default)

Steps provided assume you will run these commands locally and have the $400 credits linked to a GCP account.

1) Install CLIs

```powershell
choco install googlecloudsdk  # Windows (or use installer)
npm install -g firebase-tools
```

2) Authenticate and create project

```powershell
gcloud auth login
gcloud projects create YOUR_PROJECT_ID --name="guitar-hero-game"
gcloud billing accounts list
gcloud beta billing projects link YOUR_PROJECT_ID --billing-account=YOUR_BILLING_ACCOUNT_ID
gcloud config set project YOUR_PROJECT_ID
firebase login
```

3) Enable APIs

```powershell
gcloud services enable run.googleapis.com cloudbuild.googleapis.com storage.googleapis.com
```

4) Build and deploy frontend (Firebase Hosting)

```powershell
npm install
npm run build
firebase use --add YOUR_FIREBASE_PROJECT_ID
firebase deploy --only hosting
```

5) Build and deploy signaling server to Cloud Run

From repo root:

```powershell
gcloud builds submit --tag gcr.io/YOUR_PROJECT_ID/signaling-server
gcloud run deploy signaling-server --image gcr.io/YOUR_PROJECT_ID/signaling-server --platform=managed --region=us-central1 --allow-unauthenticated --port=8080
```

6) Create Cloud Storage bucket for music

```powershell
gsutil mb -l us-central1 gs://YOUR_PROJECT_ID-music
# optional: make public
gsutil iam ch allUsers:objectViewer gs://YOUR_PROJECT_ID-music
```

7) Set environment variables (example)

```powershell
gcloud run services update-env-vars signaling-server --update-env-vars=LOG_LEVEL=info
```

Notes:
- Replace `YOUR_PROJECT_ID` and billing/project IDs where appropriate.
- The `server/Dockerfile` exposes `PORT=8080` for Cloud Run.
- If you prefer, you can deploy the signaling server from source with `gcloud run deploy --source .`.
