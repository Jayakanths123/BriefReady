# BriefReady API

This draft records the API contract implemented milestone by milestone.

- `GET /api/health`
- `POST /api/requests`
- `DELETE /api/requests/:id`
- `GET /api/requests`
- `GET /api/requests/:id`
- `POST /api/requests/:id/replies`
- `GET /api/runs/:runId`
- `POST /api/requests/:id/runs/retry`
- `GET /api/requests/:id/items/:ref/history`
- `POST /api/requests/:id/approve`
- `GET /api/requests/:id/brief`
- `GET /api/requests/:id/questions`

All mutating API responses use JSON and consistent error objects.
