<!-- prompt: Draw the signup flow for a reading app: email, verify code, choose genres, done. Show the failure path when the code is wrong. -->
# Sign-up flow

(Open app)!green
[Enter email]!box
[Send code]!box
<Code correct?>!orange
[Choose genres]!blue  [Show error]!red
(Done)!green
[Open app, Enter email, Send code, Code correct?]!arrow
[Code correct?, Choose genres]!arrow "yes"
[Code correct?, Show error]!arrow!dashed "no"
[Show error, Send code]!arrow!elbow "resend"
[Choose genres, Done]!arrow
