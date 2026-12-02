<!-- prompt: A decision tree for what to read next based on mood and time. -->
# What to read next

<In the mood for fiction?>!orange
<Have a week?>!yellow  <Want to learn?>!yellow
[Long novel]!green  [Short stories]!green  [Science book]!blue  [Essays]!blue
[In the mood for fiction?, Have a week?]!arrow "yes"
[In the mood for fiction?, Want to learn?]!arrow "no"
[Have a week?, Long novel]!arrow "yes"
[Have a week?, Short stories]!arrow "no"
[Want to learn?, Science book]!arrow "yes"
[Want to learn?, Essays]!arrow "no"
