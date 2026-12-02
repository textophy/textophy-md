<!-- prompt: State machine for a book on a shelf: want to read, reading, paused, finished. Paused can go back to reading. -->
# Book states

(Want to read)!gray
(Reading)!blue
(Paused)!orange  (Finished)!green
[Want to read, Reading]!arrow "start"
[Reading, Paused]!arrow "pause"
[Paused, Reading]!arrow!dashed "resume"
[Reading, Finished]!arrow "last page"
