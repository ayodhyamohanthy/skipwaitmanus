# inbox-signin captures (QA-test-inbox-signin, D-516)

Redacted captures from the canonical focused inbox sign-in proof: `live-qa.yml` run
[49722682450](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49722682450),
`mode=inbox-signin`, on main `19f194ca1` (API `663d921eb`, web `dbeb25990`, both stable through the run).

Both fixed D-393 reviewer accounts signed in by real Testmail-delivered code and by emailed link at
1280 and 390; the seeker code cell proved the 30 s resend cooldown (429), an older live code after
resend, and replay refusal of both spent codes, and both roles proved wrong-role and sink negatives.

File names are `<role>-<viewport>-<path>-<width>-<step>.png`; `summary.json` is the allowlisted
redacted summary. No email address, code, sign-in link, namespace, cookie or token appears in any
artifact (the page DOM is redacted before each capture).
