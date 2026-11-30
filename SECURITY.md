# Security

## Reporting a problem

Write to **security@wirebender.net**. Please do not open a public issue for a security problem.

It helps to say:

- what you found, and where (a route, a page, a file);
- how to reproduce it, as exactly as you can;
- what someone could do with it;
- the WireBender version, or the address of the server you saw it on.

WireBender is a small project. You will get an answer as soon as we can give one, and we will
tell you when the fix is released. If you want to be named in the release notes, say so.

## What is covered

- The code in this repository: the app, the server, the API, the MCP server and the CLI.
- A server running it, when the problem comes from WireBender itself and not from how that
  server was set up.

The latest release is the one that gets fixes.

## Testing

Please test on your own copy (`pnpm dev`, or the Docker image), not on a server other people
use. Do not read, change or delete boards and accounts that are not yours.

## Not a security problem

WireBender's check is advisory only: it never says a board is safe to power. A wrong or missing
finding is a bug, and an ordinary issue is the place for it.
