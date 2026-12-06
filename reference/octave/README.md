# Octave transcripts of the pinned listing (G1.2)

These logs are the stdout of the **unmodified** `top88` listing, run under GNU
Octave to settle gate G1.2. The listing itself is **not** committed (the authors
reserve all rights; see [`../NOTICE`](../NOTICE)) - only its URL, SHA-256 and
derived numbers are recorded.

| Field | Value |
|---|---|
| Listing | `https://raw.githubusercontent.com/yuloveyet/TopOpt/master/top88.txt` |
| SHA-256 | `aacfc6b9df229a5eac98b081ba1233c7a8a15f102b20a925d01732aba02564f0` |
| Bytes | 4,948 |
| Interpreter | GNU Octave 11.3.0 (x86_64-w64-mingw32) |
| Date | 2026-12-06 |
| Parameters | `top88(60,20,0.5,3,2.4,ft)` with `ft=2` and `ft=1` |

The script was run verbatim; the only driver code printed the `BEGIN`/`END`
markers and opened a `diary`. Reproduction (after placing the hash-verified
listing as `top88.m`):

```matlab
more off;
diary('mbb-ft2.log'); top88(60,20,0.5,3,2.4,2); diary off;
diary('mbb-ft1.log'); top88(60,20,0.5,3,2.4,1); diary off;
```

Final compliance: **233.7146** (`ft=2`) and **216.8137** (`ft=1`), against the
L1 golden values 233.714573 and 216.813663 - relative differences `1.2e-7` and
`1.7e-7`, far inside the registered 2% gate. The worst per-iteration deviation
across either trajectory is `2.2e-7`, i.e. agreement at the listing's 4-decimal
print precision. See [`../../docs/gates/milestone-1.md`](../../docs/gates/milestone-1.md).
