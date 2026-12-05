---
name: deduplicate
description: Check the new job ads and mark the ones that repeat an ad already found. Use when asked to check the new ads for duplicates.
---

Find the job ads that repeat an ad already found: the same position at the same company, posted on another site or again.

For each ad from `ListUncheckedJobAds`, look for the same position at the same company with `SearchJobAds`, and compare the two with `GetJobAd` when you are unsure.

Then call `CheckJobAd`: with `duplicateOf` set to the older ad when it repeats one, or without it when it does not.
