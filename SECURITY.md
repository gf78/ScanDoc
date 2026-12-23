# Security

ScanDoc runs entirely in the browser: no server-side processing, no
accounts, no outside requests. Still, if you find a weakness (for example a
way around the Content Security Policy, the file hashes or the service
worker), please report it privately and not as a public issue:

**scandoc@gf78.net**

Please include the browser and version, the steps to reproduce, and what
an attacker could do with it. You will get an answer within a few days.
Only the latest version is supported.

## Known trade-off: `connect-src https:`

The page's Content Security Policy allows connections to any HTTPS address,
not only to its own origin. The optional upload needs this: you choose the
server yourself, so its address cannot be in a policy that is the same for
everyone. The cost: if foreign code ever ran in the page, the policy would
not stop it from sending data away.

What limits this: nothing is sent unless you set up an upload; only scripts
from the app's own origin may run (`script-src 'self'`, SRI hashes, Trusted
Types); the workers (text recognition, page making) may only connect to the
app's own origin. If you host ScanDoc yourself and do not use the upload, or
only one server, replace `https:` with nothing or with that server in the
`<meta>` tag of `index.html`, in `sw.js` (then run `node tools/hash.mjs`)
and in the headers of your server.
