# Security

IC Research is a local, single-user application. It has no accounts and no
authentication. Anyone who can reach it can read the library and use the keys
configured for it.

Run it on your own machine. Do not expose it on a network you do not control.
Docker Compose publishes the web app (3000), the API (8000), Postgres (5432),
Qdrant (6333), and Redis (6379). The Postgres user and password in
`docker-compose.yml` are `ic_research` / `ic_research`. That pair is a local
default, not a secret you should rely on outside your machine.

Keep provider keys in `.env`. That file is gitignored. Do not commit it, and
do not paste keys into issues.

If you run a modified copy as a service other people can reach, the GNU Affero
General Public License requires you to offer them the source of that copy.
See [LICENSE](LICENSE).

Report a vulnerability to hello@intelligencepercompute.com and
kailash@intelligencepercompute.com.
