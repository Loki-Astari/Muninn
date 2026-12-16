# Security Policy

## Reporting a vulnerability

Please **do not** report security problems in a public issue.

Use GitHub's private reporting instead: on the repository page open **Security → Report a vulnerability**
(https://github.com/Loki-Astari/Muninn/security/advisories/new). Include the steps to reproduce, what an
attacker could do, and the version or commit you tested.

You can expect an acknowledgement within a week. Fixes are released as soon as they are ready, and
reporters are credited unless they prefer not to be.

## Supported versions

Muninn is young: only the latest release on the `main` branch receives security fixes.

## What Muninn is designed to withstand

Muninn serves files from your disk, so these are treated as security bugs:

- reading or writing any file outside a configured MurderSpace (including through `..`, encoded paths or
  symbolic links);
- script running in the page from the content of a note, or from a file in a MurderSpace (an `.svg` or
  `.html` file in a cloned git repository, say);
- another web site, or another host name pointed at 127.0.0.1, being able to use Muninn's API;
- Muninn answering on any network interface other than localhost.

Out of scope: anything that needs the attacker to already be able to change your `~/.Muninn/config.json`
or to run code as your user.
