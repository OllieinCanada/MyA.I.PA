# Firstry V2.5 isolated Niagara lab

The registered inbound repeat line uses the V2.4 manager and voice transport with the V2.5 location check. Other profiles retain their original flow. This version keeps the Nova-3 vocabulary, conditional ceiling fan disclosure, callback check, safety stops and separate SMS decision.

1. The manager collects the town, then the street before asking for a name. A town volunteered with the job can fill the first step.
2. It compares the name with the 24 supported Niagara place names using normalized spelling, edit distance and English consonant groups. Similarity can propose a question only.
3. The manager checks the exact civic number and normalized street, including type and direction. A unique Grimsby match can corroborate a clear Grimsby reply. Lincoln also contains Vineland and Jordan Station, so a Lincoln match cannot establish Beamsville.
4. An uncertain town gets one clarification. A single proposed town permits an affirmative. A choice between Beamsville and Grimsby requires a name or the requested Bravo or Golf cue. Conflicting civic evidence cannot grant coverage. An unresolved town alone stays unverified. A missing directory entry preserves the caller's address for readback and the lab receipt.
5. Service eligibility remains separate. The lookup never approves pricing, authorizes texts, schedules work or verifies a unit.

## Directory

The lab reads the [Niagara Region Address Points](https://www.arcgis.com/home/item.html?id=574a111cfe26426a90f1266cb5803d53) public layer at startup. It fetches active records in fixed pages independent of calls. It checks the source count, unique IDs and all 12 municipalities before publishing a single in-memory index. Each call uses its starting snapshot. The public health response exposes version, loading status and record count. During warm-up or an outage the lab can still request spoken confirmation. Caller data never enters the public queries. Refresh on restart.

Run `node --test firstryLocation25.test.js repeatPhone24.test.js` from this directory for offline tests. The tests use synthetic records. Keep downloaded indexes and call transcripts outside Git.
