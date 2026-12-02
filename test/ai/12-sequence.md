<!-- prompt: Login sequence between user, app, API and database. -->
# Login

[User]!round  [App]!blue  [API]!purple  [DB]!db
[User, App, API, DB]!arrow "password" "POST /login" "SELECT"
[DB, API, App, User]!arrow!dashed "row" "token" "welcome"
