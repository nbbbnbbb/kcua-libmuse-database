"""Restore missing characters only in reviewed accession groups."""
REPAIRS = {"谷口香?":"谷口香嶠","?本一洋":"梥本一洋","鄭?裳":"鄭褧裳","久保田米?":"久保田米僊","柴田?真":"柴田是真"}
GROUPS = set(["10060","10091","10113","10115","11628","11629","11630","11631","11632","11633","11634","11635","12279","13252","13752","13753","14025","14026","14178","14511","14512","20246","20261"])


def restore_artist(work):
    if work.get("artist") and str(work.get("id", ""))[:5] in GROUPS:
        work["artist"] = "･".join(REPAIRS.get(n, n) for n in work["artist"].split("･"))
    return work
