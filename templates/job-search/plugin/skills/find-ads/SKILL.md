---
name: find-ads
description: Run the active searches of the job search and add the job ads that fit them. Use when asked to run the searches or find job ads.
---

Read the active searches with `ListSearches` and look for the job ads that fit each one. Pass the `searchNum` of the search an ad fits to `AddJobAd`.

Look on these sites, with the skills of the directory you are in when it has any:

- Lenny's Jobs: https://www.lennysjobs.com/jobs.
- LinkedIn: fetch https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search with `keywords`, `location` and `start`, which needs no sign-in, then each ad at https://www.linkedin.com/jobs/view/<id>.
- Hacker News: read the latest `Ask HN: Who is hiring?` thread. Find it with https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring and fetch its comments from https://hn.algolia.com/api/v1/items/<id>. Each top-level comment is an ad; its URL is https://news.ycombinator.com/item?id=<comment id>.

Set `source` to `Lenny's Jobs`, `LinkedIn` or `Hacker News`.

Before you add an ad, ask `SearchJobAds` for its URL and skip one that is there. Add each ad with `AddJobAd`, with the whole ad as markdown in `description` and what the job is in two or three sentences in `summary`.

Leave out a field the ad does not state. Give a salary that another site estimates with `estimated`.

The message that ends the run says how many ads you added.
