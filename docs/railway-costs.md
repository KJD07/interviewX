# Railway cost checks

Check **Usage** for this project's cost by service, or run `railway usage projects --project <project-name>` with the [Railway CLI](https://docs.railway.com/cli/usage). Compare equal time ranges before and after rollout. Use the change in cumulative egress over each interval. Check average memory and CPU across all replicas.

## Service settings

| Service | What to check |
| --- | --- |
| Next.js | Build the final stage of `frontend/Dockerfile`. Clear any development start override so the production image starts Node directly. |
| Django API | Keep the ASGI server running for live interviews. Use `INTERVIEW_SCORING_SYNC=false` when the grading worker is running. |
| Grading worker | Keep `python manage.py run_interview_workers --concurrency 8` running for deadlines, email and grading. Check for obsolete RQ replicas after the old queue drains. |
| Jobs sweeper | If you run a dedicated sweeper, use the scheduled option below to release memory between sweeps. |

Use the [private network](https://docs.railway.com/networking/private-networking) within the same Railway environment. For a database service named Postgres, set `POSTGRES_HOST=${{Postgres.RAILWAY_PRIVATE_DOMAIN}}` and `POSTGRES_PORT=5432` on the API and workers. Keep database names and credentials unchanged. This app reads `POSTGRES_*` directly. Setting only `DATABASE_URL` has no effect. For a service named Redis, use its private `REDIS_URL` reference and check any explicit `REDIS_CACHE_URL` and `REDIS_CHANNEL_URL` overrides. Verify the actual service names and internal ports first. Browser API URLs still need to be public.

## Optional scheduled jobs sweeper

If a dedicated sweeper already runs continuously, change that service to a [Railway cron job](https://docs.railway.com/cron-jobs). Keep the API and interview worker on their normal schedules.

1. Use the backend image with start command `python manage.py sweep_jobs --once` and cron schedule `*/10 * * * *`. Set `RUN_MIGRATIONS=wait` and `COLLECTSTATIC=false` on the sweeper when the API applies migrations. Disable automatic restarts on successful exit.
2. Keep `JOB_REFRESH_HOURS=5` consistent across the API and sweeper. Each invocation checks the same database lock and freshness window as the continuous worker. Most checks exit immediately. A due refresh still fetches all configured boards.
3. Verify a due run logs `job sweep finished` and the jobs page shows the updated refresh time. Use `JOB_SWEEPER_EXTERNAL=true` on the API when the schedule is active. This keeps the request fallback for a missed refresh.

If you rely on the API's existing on-demand refresh alone, leave `JOB_SWEEPER_EXTERNAL` unset. There is no idle sweeper service to remove in that setup.
