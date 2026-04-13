# HTTPS certificates (local dev)

**If these files are missing**, the server starts **HTTP** on port 8000 (`http://localhost:8000/...`) so you can develop without mkcert.

To use HTTPS, add:

- `localhost-key.pem`
- `localhost.pem`

Generate with [mkcert](https://github.com/FiloSottile/mkcert) (see `../howto.txt`). Do **not** commit keys. You can also force HTTP anytime: set **`DEV_HTTP=1`** in `.env`.
