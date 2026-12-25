# Deployment assessment

Checked official provider documentation on 2026-12-25. No backend is deployed yet.

## Decision

There is no backend option I can confirm as both reliable for this PaddleOCR stack and truly zero-cost under the stated constraints. I did not create a provider resource.

| Provider | Current published free resources | Fit for this app | Result |
|---|---|---|---|
| Render Free Web Service | Docker supported; 0.1 CPU and 512 MB RAM; 750 instance hours per workspace/month; sleeps after 15 idle minutes and takes about a minute to wake | Measured local process peak was about 496 MB, leaving negligible headroom before container/allocator variance. The tier can restart or suspend and has ephemeral filesystem. | Reject: memory is too tight for dependable OCR. |
| Hugging Face Docker Space | CPU Basic lists 2 vCPU and 16 GB, but current account docs say Docker/Gradio CPU Basic creation requires PRO (individual) or Team/Enterprise. Static Spaces are free. | Runtime resources would fit, but account plan is paid. | Reject: violates zero-cost requirement. |
| Oracle Cloud Always Free | A1 ARM compute quota is 2 OCPU and 12 GB RAM equivalent, 1,500 OCPU-hours and 9,000 GB-hours monthly; resource availability is not guaranteed. Account creation commonly requires phone and credit card. | The 3.2.0 PyPI release page lists a CPython 3.11 aarch64 wheel, but Paddle's installation guide says its supported processor architecture is x86_64 and currently does not support arm64. This conflict means a real PaddleOCR 3.3.2 inference build on Oracle ARM is not verified. | Possible experiment only; not a confirmed compatible deployment. |
| Vercel Hobby / GitHub Pages | Free static frontend hosting with HTTPS; not persistent CPU backend hosting. Vercel Hobby is for personal/non-commercial use. | Appropriate for Vite frontend only after a working HTTPS API exists. | Frontend candidate; no backend. |

Sources: [Render free service limits](https://render.com/docs/free), [Render plans](https://render.com/docs/compute-plans), [Hugging Face Spaces overview](https://huggingface.co/docs/hub/spaces-overview), [Hugging Face Docker Space requirements](https://huggingface.co/docs/huggingface_hub/guides/manage-spaces), [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [Oracle signup requirements](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm), [PaddlePaddle 3.2.0 files](https://pypi.org/project/paddlepaddle/3.2.0/), [Paddle installation architecture requirements](https://www.paddlepaddle.org.cn/documentation/docs/en/install/index_en.html), [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Vercel Hobby terms](https://vercel.com/legal/terms), [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).

## Alternatives requiring a user decision

1. **Try Oracle Always Free ARM as an experiment.** No compute charge if usage stays within Always Free quotas, but Oracle account signup commonly requires a payment card. Paddle ARM support is unresolved; deployment and genuine inference must be tested before calling it viable. Do not upgrade to Pay As You Go or add paid resources.
2. **Use a paid x86 CPU host with enough memory.** This is the straightforward supported architecture, but it violates the requested zero-cost condition, so no paid resource should be created.
3. **Use Hugging Face Docker Space only if an existing PRO/organization subscription is already available.** Do not purchase a plan for this project.
4. **Keep the API local or use a machine/account that already provides a compatible x86 Linux host.** A laptop-hosted API is not independent of the laptop and is not a public always-on deployment.

## Frontend configuration prepared

- Vercel project root: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- API origin: `VITE_API_BASE_URL` (must be an HTTPS backend URL; the production app has no localhost fallback)
- API CORS: backend `CORS_ORIGINS` must contain the exact deployed frontend origin
- SPA fallback: Vercel rewrites unknown routes to `/index.html`; GitHub Pages workflow publishes a `404.html` SPA fallback.
- HTTPS is automatic on Vercel and GitHub Pages domains.

`frontend/.env.example` is for local development only. Never put credentials in `VITE_*` variables; Vite embeds them into public JavaScript.

## Public data and functions

Research product entries and annotations are stored in each visitor's own browser IndexedDB and are not sent to the backend. The repository excludes local Open Food Facts image collections, metadata snapshots, synthetic OCR result captures and ground-truth CSVs. Public visitors can still use the local research screens for their own browser data; they cannot read another visitor's IndexedDB. There is no central annotation database or access-control service.

Current backend already accepts only JPEG/PNG/WebP, enforces a 10 MiB limit and dimension checks, initializes readiness lazily and serializes inference through one process-local lock. A production host still needs a verified resource budget and external end-to-end smoke test. Model weights can be downloaded from PaddleX on first initialization; cold startup and provider filesystem/cache persistence must be checked on the selected host.

## Account connection required

The workspace has no GitHub, Vercel or Oracle deployment connector. `git` and `gh` are installed locally but no public repository or remote is configured. Publishing requires the user to authenticate with GitHub and decide whether to attempt Oracle's card-gated Always Free ARM experiment despite the Paddle support conflict. No token or account credentials should be pasted into chat.
