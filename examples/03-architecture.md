---
page: slide
---

# How a request travels

[Browser]!round^web  [CDN]!gray
[API server]!blue^api
[Postgres]!db!purple^db  [Object store]!db^files
[^web, CDN, ^api]!arrow "HTTPS" "proxy"
[^api, ^db]!arrow!both "SQL"
[^api, ^files]!arrow!dashed "covers"
