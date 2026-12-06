# Enterprise interview operations

## Interview behavior

The server snapshots up to 16 approved questions and their private rubrics when an assessment starts. Candidates see questions one at a time. The live interview uses fixed workspace guidance, accepts `skip` or `pass`, and submits automatically after the last question or when time expires. A candidate needs a verified account matching the invite. An invite can resume its existing session. Employers review automated scores and supporting excerpts in their dashboard.

Candidate audio is transcribed by the browser where supported. Text entry is available. Proctoring captures flagged moments. Optional live camera uses separate WebRTC signaling.

## Deploy

1. Stop the legacy scoring worker and apply Django migrations before starting the updated services. Roll out the frontend and backend together so the live camera WebSocket handshake and interview turn protocol match.
2. Run ASGI replicas behind a TLS load balancer. All replicas should share PostgreSQL and Redis, with common signing and CORS configuration. Set the ingress body limit to cover authorized proctoring clips. Preserve WebSocket upgrade headers. Keep Redis and PostgreSQL private.
3. Set `INTERVIEW_SCORING_SYNC=false` on the API and worker. Replace `rqworker default` with `python manage.py run_interview_workers --concurrency 8`. The worker handles deadlines, grading, and queued invite email. Scale worker replicas separately from the API. Configure OpenRouter and the email provider on workers. During rollout, each scoring job has a database lease, and expired leases are recoverable.
4. Configure private shared object storage for proctoring clips and a retention period appropriate for the organization. Use a transaction pooler as needed. Set candidate quota for the campaign and confirm the organization's contract is active.
5. Check capacity before assigning a launch SLA. With the default `API_MAX_IN_FLIGHT=24`, budget at least 24 API connections per web replica, plus background connections and headroom. Tune `API_QUEUE_TIMEOUT_SECONDS` against load-balancer timeouts. A saturated replica can return HTTP 503 with `Retry-After`.

## Measure

Run the benchmark only on an isolated, disposable PostgreSQL database named `interviewx_load`. Migrate it first and configure your test ASGI replicas and workers against the same database. The test command provisions synthetic candidates and runs authenticated invite starts, answer submissions, idempotent retries, interview completion, and status checks.

```sh
python manage.py load_test_interviews --candidates 1000 --url http://127.0.0.1:18000 --url http://127.0.0.1:18001
```

Add `--grade-timeout 180` when a test grading worker is running. Track p95 response times, HTTP errors, submission-to-grade latency, worker failures, PostgreSQL connections, and database queue depth. For a 1,000-submission burst and a five-minute grading target, allow for at least 200 successful grades per minute. Size worker concurrency and provider quotas from measured grading latency and token use.

Run separate staging tests with the actual grading and email provider quotas, candidate sign-ins, long workspace answers, multiple browsers, sustained proctoring uploads, and live camera enabled where used. A provider slowdown can delay reports while candidates continue submitting interviews. Failed assessments can be retried from the employer dashboard.

## Local verification

Four production-mode ASGI replicas shared PostgreSQL 15, Redis, and an eight-slot grading worker using a stubbed model. The run completed 1,200 of 1,200 candidate flows, with zero HTTP or transport errors and all 1,200 assessments persisted. Each turn replay went through a different replica. The full burst took 79.1 seconds. Start p95 was 20.1 seconds and answer p95 was 17.6 seconds under that synchronized burst. These figures measure the local API and database path. Provider, browser, and media capacity require staging measurements.
