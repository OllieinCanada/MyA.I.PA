## Private intake

The operator loads a signed, compressed index into memory during preflight.
Run `python3 build-niagara.py` in a private session directory to refresh it.
Never commit the index or any session file. Pin the digest of the compressed
bytes, the operator public key, the scoped tool IDs and the projected signup
profile before enabling a session. A fresh boot requires a fresh preflight.
The settings-only mode cannot call or send.

The spelling index uses Niagara Region open data from
[Municipal Boundaries](https://www.arcgis.com/home/item.html?id=1738c31501b04346bfc55fa0b748b96d)
and [Address Points](https://www.arcgis.com/home/item.html?id=574a111cfe26426a90f1266cb5803d53).
The builder checks completeness and retains no unit list, coordinates or
individual names. The regional snapshot cannot guarantee delivery, unit
validity or coverage. No address is sent to a third-party search provider.

The call-scoped intake endpoint is read-only. It accepts one matching tool
invocation on a currently bound outbound call. It shares no code path with
the signed control actions. The original telephone webhook remains separate.
The two texts still require the authenticated final record and independent
application and carrier suppression checks.
