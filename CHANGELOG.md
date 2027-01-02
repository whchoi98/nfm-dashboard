# Changelog

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> The version shown in the app UI reads `APP_VERSION` from `app/src/lib/version.ts`. Keep it and `app/package.json` in sync with the top entry here.

## [Unreleased]

## [0.25.0] - 2027-01-02

### Added
- Select a Critical or Warning badge with a sparkle to start an AI analysis. On the operations home, alerts and anomalies pages you can also select the warning text. The question includes the target, readings and scope of the alert.
- Save and reuse filters in the current tab or copy a link to a filtered view from the operations home, network, anomalies, cost and insights pages.
- Search incidents by target, owner or ID, filter for unassigned or recurring incidents and copy or download a shift handoff with links to the matching incidents.

## [0.24.0] - 2027-01-02

### Added
- Select the count at the top of the operations home to jump to the items that need attention. If the check fails, you can retry from the list.
- On a wide screen, point to either chart on the operations home to compare traffic, retransmissions and timeouts at the same time.

### Changed
- The operations home puts the key metrics and trend charts first. The role tabs sit directly above the summary and rankings they change.
- The search box is in the top bar. Active filters stand out in both light and dark mode. On phones, filters and the More menu use two columns.

## [0.23.0] - 2027-01-02

### Added
- The anomalies page has a chart of all targets with errors. It shows the traffic from left to right, the errors per GB from bottom to top, and the threshold as a line, so you see whether a high rate stands on much traffic or on a few megabytes. Choose a warning or a critical mark to open its details.
- The clusters page shows the traffic of every cluster in a small chart of its own, and the retransmissions per GB for every hour of the last 7 days. An hour without data is hatched, so that it is not taken for a quiet one.
- The incidents page draws every incident on a time scale, from its start to the last time it was seen. Choose a bar to open the incident.
- The traffic chart of the operations home shows all monitors together as one line, next to the same time of the day before. For 7 days it compares with the week before. A button changes to one line for each monitor.
- A filter with many entries, such as the namespaces, has a search.
- The menu on the left can be folded to its icons. The browser remembers the choice.

### Changed
- All pages and messages judge a target the same way. A server without a Kubernetes name is now one target with all its addresses. Before, one address with little traffic could be critical on the operations home and only a warning on the anomalies page.
- The anomalies and the alerts pages show one row for each target with all its signals, grouped by cluster. The alerts page lists the same targets as the operations home, and names the clusters that could not be checked.
- The amounts on the cost page and on the cost and efficiency tabs of the insights are for a month at the traffic of the chosen range. Only the cost of the range itself stays as it is. Most amounts used to read "less than $0.01".
- The trend charts of the operations home are directly below the key metrics.
- Lines in charts are easier to tell apart and to see on a white background. From the tenth line on they are dashed.
- The flows and workload tables show 50 rows at a time, and their column names stay in view. Long rankings show the first 10 rows, and a button opens the rest.
- The AI assistant opens from the top bar. Its button no longer covers values and links at the edge of the page.
- The menu is more compact, so that all entries fit on a screen 900 pixels high.

### Removed
- The cost of the range no longer has a state such as "Warning". It came from a fixed amount that did not depend on the length of the range.

### Fixed
- The cost trend for ranges over 3 hours put hours and 5 minutes on one scale, so the newest points looked like a drop. All points are now amounts for a month.
- The traffic lines of the operations home and the clusters page no longer drop at their end. CloudWatch completes the newest 5 minutes a little later, and the chart now waits for them.
- A time that you point at in one trend chart of the operations home is now also marked in the other one.
- Long namespace names no longer run out of the filter of the network analytics.

## [0.22.0] - 2027-01-01

### Added
- Every EKS cluster has its own DNS figures. Until now only one cluster had them. The DNS tab of the insights compares all clusters by failure rate, number of queries and response time, and names the log behind the figures. Choose a cluster there to open its own figures. The operations home and the AI assistant answer for the chosen cluster as well.
- For a cluster without a CoreDNS query log the figures come from the Route 53 Resolver log. The page says what this log lacks: queries that CoreDNS answered from its cache, names inside the cluster and response times.

### Changed
- The monitors page always opens with the monitors of all clusters, also when you have chosen one cluster on another page. A cluster chosen there applies to this page only. A monitor without data of the last hour stays in the list and says so. Before, it showed 0 or was missing.
- The DNS figures count every query of the last 16 minutes. Before, they came from the newest 5,000 log lines, which are only a few seconds of a busy cluster.
- The DNS failure rate leaves out the names that a Pod tries first with the search domains of its cluster added. An NXDOMAIN answer is normal there. A name that does not exist at all still counts as a failure.
- The DNS tab marks a failure rate like the operations home: a warning from 1% on, critical from 5% on.

## [0.21.0] - 2027-01-01

### Added
- The new page Clusters compares all EKS clusters side by side: state, problems to check, traffic, retransmissions, timeouts, round trip time and nodes. A cluster that sent no data says so and never looks healthy.
- The operations home, the network, topology, flows, insights, monitors, history, alerts, incidents, anomalies, cost and reports pages have a cluster filter. The choice stays when you open another page. Lists that leave out problems of other clusters say how many.
- The dashboard is prepared to collect eight clusters. Until now it collected one. Each cluster appears as soon as its monitor delivers data.
- The AI assistant understands the name of a cluster in a question and answers with the values of that cluster. The AI analysis of a page uses the cluster chosen there.

### Changed
- With several clusters, the name of a Pod or a service ends with its cluster, for example `shop/cart@icn-eks-01`. The topology draws one box for each namespace and cluster.
- The key metrics of the operations home count only the monitors that the dashboard collects. Before, they also included a monitor made outside the dashboard, so the data transferred is lower at first. It rises as more clusters are collected. The change against the first half of the range leaves out a cluster that has just started or stopped, and the page names it.
- A range without any traffic shows a dash for cost, billed share and concentration. Before, it showed 0.

### Fixed
- Services with the same name in two clusters were counted as one, so the errors of one cluster appeared at the service of the other. They are separate now.

## [0.20.0] - 2026-12-31

### Added
- The system map introduces every part at the end of the page: what it does in the access to the dashboard, the data collection, the storage, the judging of problems and the AI analysis.

### Changed
- The anomalies, the network analytics, the topology, the operations home and the other analysis pages show their values much sooner after a new collection and for long periods. The first visitor after every collection used to wait until the whole period had been read again, up to 16 seconds for 7 days. Now only the newest minutes are read, and the values are the same.

### Fixed
- The system map said that only the History page uses Athena. The reports use it as well.

## [0.19.0] - 2026-12-31

### Added
- The latency tab of the insights shows the round trip time of every monitor for the chosen range, with minimum, median and 95th percentile. Before, the tab stayed empty, because the flows carry no round trip time. The AI assistant answers with the same values.
- You can log out from the menu. This also clears the chat and the filters of the browser tab.
- Language and theme can be chosen on the login page.

### Changed
- The insights, the anomalies and the alarms page now use the limits of the operations home for whether a rate is a warning or critical. A target is critical from twice the threshold and 10 MB of traffic on, counted over the period that the page shows, and rankings leave out rates of fewer than 5 events.
- A server without a Kubernetes name appears under its instance ID. Most analysis pages add its address.
- Load balancers and gateways on a path show their name instead of a long identifier, and the kind of a component is a word.
- The AI assistant uses several tools at the same time when a question needs them. The system map shows each of them.
- The menu stays on the screen while a long page scrolls.
- Names in the flow diagram, the area chart and the ranking of the largest connections no longer overlap. The ranking is a list with the cumulative share up to each connection.
- The settings no longer have the two entries that changed nothing, and they show how to subscribe to both kinds of alarms.

### Fixed
- A message that the mail service refuses no longer holds back all messages after it. The incident says that it was not sent, and an alarm goes off.
- The incident of a monitor that was deleted ends after a day. Before, it stayed active for ever.
- When a connection disappears, both of its ends are one incident and one message.
- Flows without a reported port no longer appear as port 0. The dependencies tab says how much traffic they have, and the history leaves the port empty.
- A server with several addresses is judged by the traffic of all of them. Before, a critical problem could appear as a warning.
- The history page explains in your language which entry is wrong.
- The alarms page lists the alarms of the incident detection as well.

### Security
- Five packages with known weaknesses are updated. None of the weaknesses could be reached in the running dashboard.

## [0.18.0] - 2026-12-31

### Added
- The new page "Incidents" keeps every network problem for 400 days: when it began and ended, how often it came back, and what the figures were at the start. Until now a problem was gone from the dashboard an hour after it ended (ADR-021).
- Critical problems can be sent by email. The message says where the problem is, how large it is and what to check first, with a first analysis of the AI and a link. Short problems and sudden spikes are only recorded, each with the reason. Messages stay off until an administrator switches them on.
- You can take an incident, write notes, and mark a problem as known for up to 30 days. Everyone sees who looks at what.
- The list "Needs attention now" on the operations home says since when a target has been critical and who looks at it.
- The system map shows the two new parts that judge the collection and send messages.
- An alarm goes off when the collection stops. Before, only a collector that ran and failed was noticed.
- Every AI answer leaves its number of tokens in the log, so its cost can be looked up per day (ADR-020). The question and the answer are not recorded.

### Changed
- After the login you land on the page you wanted to open, not always on the operations home.
- A question that needs many tools costs a quarter to a half less. The part of the prompt that was sent before is read from a cache.
- A new server of the dashboard is left in place for at least an hour after a release. The first pages after it are not slowed down twice.

### Fixed
- An answer no longer hangs when a tool does not respond. After 65 seconds the assistant goes on without it.

### Security
- The container image holds only what the dashboard needs to run. The scan found 78 known weaknesses in the image before and none in the new one.

## [0.17.0] - 2026-12-31

### Added
- The top bar shows the running version on every page and at every width. It opens the release notes: choose a version to read what was added, changed, fixed or removed in it, in Korean or English. A version has an address of its own (`/releases?v=0.16.0`).
- An "AI analysis" button beside the title of the pages in every menu: overview, network, analytics, operations and business. A click asks about this page with the filters chosen on it. The figures come first, then causes and what to check, usually within 10 to 15 seconds (ADR-019).
- The assistant can explain the topology map, anomalies, agents, top contributors, the scorecard and a report from their own figures. Before, it needed all its tools for these, which took about half a minute.

### Changed
- The system map shows the AWS services with their official icons. A part with a problem keeps its icon and gets the warning mark on its corner.
- The Decider is called "Decider - Strands v2 (Gemma 4)" on the system map and has the icon of an AI model.
- The version moved from the end of the left menu, where it came into view only at the bottom of a page and never on a phone.

### Fixed
- A page opened from a menu or a link starts at its top. Before, it opened as far down as the page before it had been scrolled.

## [0.16.1] - 2026-12-31

### Added
- A question typed into the chat shows its figures first as well. A Strands Decider on a GPU node of its own names the analysis of the question, in 206 ms in the median. When it does not answer within a second or is not sure, the question is answered with all tools as before (ADR-018).
- The stack `NfmDash-Decider`, `k8s/decider.yaml`, `scripts/deploy-decider.sh` and a runbook for it. The node costs about 1,695 USD a month, used or not.
- The alarm `nfm-dashboard-decider-fallback` for a Decider that stays silent.

## [0.16.0] - 2026-12-31

### Added
- The assistant shows the figures first. A suggested question or an "Ask AI" button puts a table above the answer, usually within a second, with the values of the page it belongs to and a link there. A workload that runs in several clusters is added up and listed per cluster, with the state the topology gives it. The answer then explains the figures in up to five sentences. On 20 questions it was complete after 4.9 seconds in the median, before after 33.6 seconds on average (ADR-016).
- "Analyze in detail" below such an answer asks the same question again with all tools.
- The figures are part of a saved chat, in Markdown and in HTML.
- The system map shows which way a question took: how its kind was found and whether figures were computed.
- Support for a Strands Decider that finds the kind of a typed question. It is not connected: without `DECIDER_URL` a typed question is answered with all tools as before.

### Changed
- The assistant judges by the thresholds of the page it is opened on and follows its rule for few events: fewer than 5 retransmissions or timeouts are not a problem, and with little traffic it judges their number and not the rate.
- A question typed after figures keeps their period and filters until the filters of the page change, or until it asks for the current state or for everything.

## [0.15.0] - 2026-12-31

### Added
- A report for the weekly meeting and the monthly summary. It covers a closed week, month or up to 31 chosen days in Korean time, for everything or one namespace, and compares with the period before it. It starts with a summary in sentences and up to 15 action items: thresholds exceeded, timeouts that last, volumes that tripled or halved, and the largest cost increases, each with its first and last time and a link to the page to check. Traffic, reliability and cost follow with daily charts and tables, and an appendix says how much of the data was collected and what the monitors see (ADR-017).
- The address of a report holds its period and namespace, so a link opens the same document again. It can be saved as an A4 PDF with page numbers, as Markdown, and each table as CSV.
- `GET /api/reports/period` for that report.
- The history page takes its dates and namespace from a link. The query still starts with the button.
- An e2e spec for the report.

### Changed
- Fewer than 5 retransmissions or timeouts are no longer marked as a warning or critical, on every page, and do not lower the reliability score of a monitor. Over 10 to 100 MB one retransmission was enough before. The tables still show the measured rate.
- The alerts page and the reliability tab use the severities of the operations home: critical beyond twice a threshold. Before, the alerts page called every breach a warning and the tab called every breach critical.
- On the movers tab, errors that rose and traffic that stopped are a warning and no longer critical, and errors that stopped have no mark.

### Removed
- The report of the last 60 minutes and its address `/api/reports`. The operations home and the alerts show the last hour.

## [0.14.0] - 2026-12-31

### Added
- The topology is a map with fixed places. It has one box per namespace, one for the EC2 nodes and one for AWS services and outside addresses, with a card per workload. A place stays the same from day to day, the normal state is grey, and a problem has a color, a sign and a word. The map draws the 20 largest connections and every problem, and lists the connections to check beside it. A card or connection opens its details, with links to the flows, the network page and the assistant (ADR-014).
- `GET /api/topology/map` for that map, with the ranges and filters of the other analysis pages (up to 7 days).
- The dashboard can be installed as an app on a computer or phone, from the settings page or the browser. Without a connection it says so and stores no pages and no query results (ADR-015).
- An e2e spec for the topology and one for the app installation.

### Changed
- All text uses NanumSquare OTF, which comes with the app.
- All pages were cleaned up in one style: a title with one sentence and the buttons at the top, one kind of card, readable text of at least 12px outside the charts, a status mark only where something is wrong, and rows separated by lines instead of boxes. Loading, empty and failed say so in their own words at the same height.
- Dates and numbers follow the language of the app. A rate per GB has one decimal everywhere, thousands are separated, and a cost below one cent is said in words. CSV files keep raw numbers.
- The change per service, on the home and on the "Changes" tab of the insights, is drawn as bars of the change itself. The arrows between the old and the new value were shorter than a pixel for most services. Names that start the same show their end.
- Number tiles have no small trend line, and the chat button no longer covers the end of a page.
- The login page has no menu, top bar or chat.
- A change says what it compares with, and a list of anomalies or alerts shows its value together with the threshold.
- The agents page has both rates and the recent collections on one card. When the data could not be read it says so instead of showing zeros.
- A report prints dark on white from the dark theme too.
- The matrix of the topology names its rows as people do, without `ip:` or `pod:` in front.
- Tests keep pale or small text, uppercase labels and stray shadows out of the pages.

### Removed
- The force graph of the topology with its packages, dragging of cards, grouping by AZ or cluster, and the slider for small traffic.

### Fixed
- An answer of the assistant that broke off because of an error or a stop looked complete. A line below it now says that it was cut off.
- For about 2 of every 5 minutes, sums and comparisons of up to 3 hours included a 5-minute part that was not collected yet. Every service then seemed to fall by about 8% against the hour before, and by 33% over 15 minutes. They now end with the last finished collection.
- The paths page said "loading" forever when the topology could not be read.
- The value column of the workload table was cut off beside the ranking.

## [0.13.1] - 2026-12-30

### Fixed
- Endpoints without a service name were blank or shown as "-/-" in the network page (views by service and namespace), in "Needs attention now", alerts, anomalies, insights and reports. The collector stores a missing name as an empty text, which the app took for a name. They now carry the name of their pod, or "Unknown" where no name was recorded.
- Alerts and anomalies wrote their numbers as finished English text, also on the Korean pages and in Korean reports. The pages word them in the chosen language.
- Category codes such as `INTER_AZ` in the traffic trends, "unknown" on the dependencies tab and the status of the availability gauge are shown in the chosen language.
- The settings page says which settings change other pages. It called the default time range a display preference although it already applies to the pages with a range filter.

### Changed
- All texts of the app were revised in Korean and English: one term per thing, no middle dots, dashes, arrows or emoji inside texts, no slogans. The menu "플로우" is now "흐름", as in the AWS console, "카테고리" is "범주", severity is "위험" and "주의", and page titles match their menu entries.
- The introduction of a page is one sentence instead of two labelled rows.
- The chat, the diagnosis and the follow-up questions follow the same writing rules: the result first, no filler, no decoration.
- A test keeps the texts of both languages in this style and checks that keys and placeholders match.

## [0.13.0] - 2026-12-30

### Added
- New page "System map" (`/system`), directly below the home in the menu. It draws the AWS services behind the dashboard and follows three flows on them: collection, page load and AI question. Every step shows its state, its values, where they come from and when they were read, and a list below the drawing says the same in words.
- Collection is shown without a click: the time since the last collection, its queries and rows, the state of the archive, and the last 24 collections with their dates and gaps. A failed query or more than 15 minutes without a collection is marked as delayed. A value that could not be read is shown as "Not available", never as normal, and so is an answer older than 120 seconds. The page asks again at once when its tab becomes visible.
- "Send request" measures one page load: the time in the network, in the server, in DynamoDB and in CloudWatch, and whether the pod still had the data in memory. The collection record and the flows are timed separately, so a slow DynamoDB shows also while the flows are cached.
- "Send question" sends one of three prepared questions to the assistant and shows what it is doing, the result and time of each tool, and the total time. A tool that failed and a Gateway that did not deliver the call are told apart, and a question ends when nothing arrives for 45 seconds. This calls Amazon Bedrock and has a cost; the page says so next to the button. A running question can be stopped.
- The steps can be played one after the other, and everything works with the keyboard. Nothing moves when the system asks for reduced motion.
- `GET /api/system` and `GET /api/system/trace`. `/api/ai` sends two more events, `tools_ready` and `tool_end`; the chat ignores them and works as before.
- Two e2e specs for the page.

### Fixed
- Stop, in the chat and on the system map, now also ends the work on the server. When the app learns that nobody waits for the answer, it closes the running Bedrock call and starts no further model call, tool call or follow-up question. Until now the server worked on until the answer was complete.

## [0.12.2] - 2026-12-30

### Fixed
- Traffic inside the clusters was counted twice. The monitor of all VPCs also sees the traffic of the cluster monitor, and the app added both reports. Every page that adds up flows now counts each of them once: Intra-AZ, Inter-AZ and Inter-VPC (bytes, retransmissions, timeouts and cost) show half of what earlier versions showed, Unclassified about half. S3 falls by a few percent, and DynamoDB, which only one monitor reported, stays the same. The health matrix of the topology is corrected in the same way.
- The KPIs from CloudWatch on the home and in reports leave out a cluster monitor where the VPC monitor, which contains it, has a value at least as large.
- The topology snapshot takes the larger of two reports instead of their sum. This part needs the new collector.
- Endpoints without a pod or service name were blank in the flow lists. They show their instance ID or IP address.
- The assistant is told that the monitors overlap, so that it does not add up their values.

### Changed
- "Cost by monitor" says that its rows can add up to more than the total.

## [0.12.1] - 2026-12-30

### Added
- The chat window can be resized: drag its edge (or the corner of the pop-out window), use the arrow keys on the handle, or press the enlarge and shrink button. The size is kept in the browser. On small screens the chat stays full screen.
- A chat answer with its question, or the whole chat, can be saved as Markdown or as an HTML page. The page works offline and loads nothing.
- While you wait for an answer, the chat shows the current step, including "analyzing the results" after the tools are done, and the seconds that have passed.

### Changed
- Range views over 3 hours no longer read the network path of every flow where the page does not show it, and all such reads share one small query budget per pod. On two CPUs a cold 7-day cost request took 6.0 s instead of 12.3 s and used 293 MB instead of 893 MB.
- Upgrade `next` from 16.2.10 to 16.4.6. `npm audit` lists no advisory for it any more.

### Fixed
- A 7-day request no longer holds up the other requests of its pod: the longest wait for `/login` meanwhile fell from 5.6 s to 0.2 s in the same test.
- Answers that use tools now appear bit by bit. Amazon Bedrock held them back and sent them in one piece at the end, because the request ended with a tool result.
- The text the assistant writes between tool calls and the answer itself are separate paragraphs, so a heading that follows is shown as a heading.
- The chat and the diagnosis page report an error when the connection ends early, instead of waiting forever.
- The chat reports an error when the assistant is still calling tools at its last step (8), instead of showing "let me check" as the answer.
- Ranges such as `1~2` and `3~4` in an answer are no longer shown as strikethrough text.

## [0.12.0] - 2026-12-30

### Added
- Operations home at `/`, in place of the overview. Role tabs (infrastructure, network, Kubernetes) show a summary and three rankings for that role. The chosen role stays in `?view=` and in the browser.
- "Needs attention now" on the home: the last hour against the hour before (thresholds and sigma from Settings, traffic no longer observed, composite conditions), CloudWatch alarms and degraded monitors. Rates and changes are listed only for a target that transferred at least 10 MB in one of the two hours, because a single retransmission over a few MB already breaks a per-GB threshold. Each row has a cause view and an "Ask AI" button that types a question into the chat without sending it. Late collection and failed reads are reported as such, not as "nothing to check".
- The four KPIs and the traffic trend on the home follow the selected range (15m to 7d).
- Quick jump (`Ctrl+K` or `Cmd+K`, or the button in the top bar) finds menus and network entities from any page.
- The top bar shows when data was last collected and warns after 15 minutes without a new cycle.
- AZ-to-AZ traffic heatmap on the home, and a prior-to-current change chart per service on the home and the Insights movers tab (`ztd-charts` 0.14.0).
- New read APIs: `/api/kpis`, `/api/home`, `/api/attention`, `/api/status`. `/api/alerts` now names the CloudWatch sources it could not read (`unavailable`) and whether the two windows could be compared (`compared`), and `/alerts` shows both.

### Changed
- Range, namespace and category are kept across the home, Insights, Network, Cost and Anomalies, with a button to reset them. The filter bar stays at the top while scrolling on tablet and desktop widths only.
- The server renders the chosen language (cookie `nfm-lang`), so English users no longer see Korean first. A first visit follows the browser language, and the OS theme applies until you pick one.
- Warning and critical states in stat tiles and summary cards show an icon and a word, not color alone.
- Two periods are compared only when both hold at least 80% of their parts, at every range; up to 3 hours the current one may always lack its newest bucket, which is still being collected. Otherwise the home list and Anomalies keep the threshold signals (Anomalies over 3 hours shows nothing), and Anomalies, the Insights movers tab and `/alerts` say that there is not enough data. `/alerts` then lists no spike events.
- "Nothing to check" on the home appears only after everything was read: not when the last collection's queries failed, the current hour is empty, or the hours could not be compared. The list names failed queries, alarms still loading and a category filter that does not apply to it.
- A monitor without an availability value is not counted as healthy, and the reliability card shows no score without one.
- The transfer KPI says that it is a 5-minute average, the KPI row and traffic trend that they cover all namespaces, the breach count its thresholds, and the DNS cards the age of their aggregate.
- A page shows only the data of its current filters and shows loading until they are answered.
- NFM CloudWatch reads are shared between pollers and kept for 30 seconds.
- Production moved from ECS Fargate to two EKS pods: CloudFront reaches them through a VPC origin and an internal ALB in `icn-vpc-01` (ADR-012). The distribution and its address stay, `nfm.whchoi.net` is the official address, and the ALB alarms watch the new ALB. New images are rolled out with `scripts/deploy-eks.sh`.
- Move the AI chat, diagnosis and follow-up questions to Claude Sonnet 5.6 with an explicit effort (`medium`, follow-ups `low`), and the fallback model to Claude Sonnet 5.5. The chat tool loop now sends reasoning blocks back with the tool results.

### Removed
- The overview page with its six summary cards, and `GET /api/overview`. Scripts that called it should use `/api/kpis` and `/api/home`.

### Fixed
- The refresh button in the top bar now reloads the pages that poll. Search reads again as you type, and History only when you submit its form.
- The counters on `/anomalies` show warning when no anomaly of that kind is critical.
- A pod chosen from search results now filters the Flows page.
- Follow-up questions no longer send `temperature`, which Sonnet 5.x rejects. An answer without text (for example a refusal) is now reported as an error instead of an empty message.

## [0.11.0] - 2026-07-15

### Added
- Hourly rollup tier: the collector writes hour-grain HFLOW rows (same item shape, counters summed, RTT averaged, top-200 per monitor/metric/category, 15-day TTL) after each closed hour, auto-backfilling the last 7 days on first deploy; lens reads over 3h use closed-hour rollups plus a live 5-minute tail, cutting a cold 24h read from ~1,440 to ~180 queries and 7d to ~840 (ADR-009).
- Restore the 7d interactive range on the lens pages, superseding the 24h cap (ADR-008).
- Real User Monitoring via aws-rum-pipeline: `RumProvider` loads the self-hosted RUM SDK and stamps every event with `appName: nfm-dashboard` (page views, SPA route dwell time, Core Web Vitals, JS errors). Enabled only when `NEXT_PUBLIC_RUM_ENDPOINT`/`NEXT_PUBLIC_RUM_API_KEY` are exported before `scripts/build-push.sh` (Docker build args).
- Anomaly detail panel: selecting a row on `/anomalies` opens a right-hand slide-over with entity detail (metric, current-vs-baseline, overshoot, severity) and working deep links: `/topology?focus=<ns/name>` focuses the node, `/network?ns=<namespace>` presets the namespace facet; the panel live-updates with polling and auto-closes when the anomaly resolves.
- Fancy report on `/reports`: a styled `ReportDocument` leads with a cost-estimation-basis block (inter-AZ transfer rate, billed categories, monthly run-rate), then KPI tiles, a per-category cost table, top talkers, and anomalies, with a Download PDF button (browser print-to-PDF). The `.md`/`.csv` downloads stay.
- Network Analytics `port` destination scope (G1): the source-to-destination matrix aggregates the destination side by target port, with well-known ports labeled (HTTPS, DNS, PostgreSQL, and so on).
- DNS resolver comparison (G3): the collector aggregates per-source DNS stats (`bySource`, CoreDNS vs Route53 Resolver: p50/p95 latency, fail rate, sample count) and the Insights DNS tab renders a resolver-comparison panel. Resolver latency shows "no data" instead of a fabricated 0 ms when Route53 Resolver query logs carry no latency sample.
- Composite-condition view (G5) on `/alerts`: a dashboard highlight listing service entities that breach two or more signals at once (high retransmission rate and a large window-over-window volume drop). It is an app-side signal, not a CloudWatch alarm.
- Per-page intro boxes: each of the 17 sidebar pages shows an overview/features (개요/기능) description box under its title, via a shared `PageIntro` component with bilingual copy.

### Changed
- The middleware now honors an explicit `AUTH_DISABLED=1` in production, injected only via the `authDisabled` CDK context (default OFF, so login is enforced). Only the Cognito session gate is skipped when set; the `x-origin-verify` CloudFront perimeter and all Cognito resources stay either way (ADR-005). `scripts/smoke.sh` / e2e mirror the toggle via `E2E_AUTH_DISABLED`.
- Align the flows/lens cache to the collector cycle: cached windows and computed lens responses (`cachedLens`, wired into the 8 pure flow-lens routes) stay valid until the collector writes a new cycle or the 5-minute bucket grid rolls, so polling serves from memory between cycles (measured: `/api/network?buckets=72` from 4.5 s to 0.02 s, `/api/anomalies?buckets=288` from 40 s to 0.13 s warm) while new data still appears within ~15 s of a cycle write. ElastiCache Serverless was evaluated and declined for the single-task topology (ADR-007).
- Cap interactive lens time ranges at 24h (`MAX_BUCKETS` 288): the 7d option moves off the lens pages until collector pre-aggregated rollups land; 7d+ queries are served by the Athena-backed `/history` page (ADR-008). Legacy `?buckets=2016` requests clamp to 288, and a persisted 7d default range falls back to 1h. (Interim during 0.11.0 development; superseded by the hourly-rollup tier in this same release, ADR-009.)
- Raise the app task to 4096 MiB (with a V8 heap ceiling via `NODE_OPTIONS=--max-old-space-size=3072`) and the ALB target group `unhealthyThresholdCount` to 5, so a slow cold 24h window compute can no longer get the task killed mid-computation.

### Fixed
- Production 502/504 outage (2026-07-14): the 2 GB task was OOM-killed (exit 137) under analytics load. The DynamoDB bucket-query fan-out queued hundreds of requests on the SDK's default 50-socket agent (stalling every menu) while multi-day raw flow windows filled the heap. Fixed with a 512-socket keep-alive agent, `getFlowsWindowPair` joining the shared window cache with a single concurrency pool across both halves, settle-based cache eviction, and the 4096 MiB task.
- CPU crash loop (2026-07-15): opening a 7d lens view cold ran minutes of synchronous fetch+aggregation on the 1-vCPU task, blocking the event loop until ALB health checks killed the task; the in-process cache died with it and browser polling immediately re-triggered the same cold compute on the replacement. Fixed by the interim 24h cap (superseded by hourly rollups in this release) and the health-check tolerance above.
- Intermittent login failure ("first attempt fails, retry works"): concurrent `/api/auth/login` calls (stale tabs after re-enabling auth, or a double button press) overwrote the one-shot `state`/`pkce`/`nonce` cookies, so the first callback failed CSRF `state` validation. The callback now transparently auto-restarts the login once on a transient/CSRF failure (guarded by an `nfm_auth_retry` marker against loops); token-exchange / id_token-verification failures are not retried. The failing step is now logged (step name only, no secret values).

## [0.10.0] - 2026-07-12

### Added
- **Sortable ranked lists**: the value-ranked lists (top talkers, target ports, DNS domains/query-types/failures/resolvers, cost by cluster/namespace/monitor, reliability hotspots, scorecard worst monitors, top movers, slowest paths, cross-AZ, hop composition) gain an opt-in click-to-sort header: sort by name or value, ascending/descending, keyed off raw values. Compact overview/flows/workload teasers keep their fixed top-N ranking.

## [0.9.0] - 2026-07-12

### Added
- **Sortable data tables**: click a column header to sort ascending/descending with type-aware comparison (string, number, boolean), applied to flows, latency tail-paths, reliability breaches, network pairs, workload contributors, agent coverage, and the Athena history results (numeric/string column sniffing). Sorting keys off raw values (not the formatted display text), preserves each table's default order until you click, and adds `aria-sort` for accessibility.

### Changed
- The agent-coverage table now defaults to a deterministic `instanceId` ascending order (previously the arbitrary EC2-API order).

## [0.8.0] - 2026-07-12

### Added
- **Topology node grouping** (namespace / AZ / cluster) with collapse/expand and aggregate edges: collapse a dense pod map into a handful of group nodes and expand only what you are investigating; the AZ mode surfaces cross-zone traffic.
- **Click-to-isolate ego-network** (1- or 2-hop) plus a **canvas search** that focuses and pans to a node.
- **Min-traffic threshold slider** (with a hidden-edge count) and an **interactive health legend** (click a status to isolate that class).
- **Node kind icons** (pod / node / vpc / external) plus **cross-AZ** and **high-retransmit badges**. Colour stays reserved for health, so the extra signals use shape/icon/badge.
- **Deterministic topology layout** with persisted node positions (stable across reloads and filter changes) and a **live minimap**.

## [0.7.0] - 2026-07-12

### Added
- **7-day analytics range**: the time-range selector gains a `7d` option (analytics query window raised from 24h to 7 days, up to `MAX_BUCKETS` 2016 five-minute buckets). The per-bucket flow-query fan-out is now bounded (concurrency pool) so a wide window doesn't storm DynamoDB.
- **Flow archive (S3 + Parquet)**: every flow write is streamed (from DynamoDB Streams through a transform Lambda to Kinesis Firehose with Parquet conversion) to a date-partitioned S3 archive before the 7-day DynamoDB TTL deletes it, catalogued in AWS Glue (`nfm_dashboard.flows_archive`, partition projection on `dt`) and queryable via an Athena workgroup.
- **History page** (`/history`): an Athena-backed page to query the archive over an arbitrary date range (beyond the live 7-day hot path), with on-demand queries, monitor/namespace/metric filters, and a results table.

### Changed
- Grant the app task role least-privilege Athena/Glue/S3 permissions (for `/api/history`); add DynamoDB Streams to the flows table.

## [0.6.0] - 2026-07-11

### Added
- **Overview summary cards**: 6 at-a-glance cards on the landing page: reliability score (SLO 0..100), estimated monthly cost run-rate, billed-traffic ratio, DNS health (failure rate + resolver p95), traffic concentration (top-pair share), and monitor status (healthy/total). Each deep-links to its detail page.

### Changed
- **Left sidebar navigation**: replaced the horizontal top-nav with a grouped left sidebar exposing all menus across 6 sections (Overview / Network / Analysis / Operations / Business / Tools); controls (refresh, language, theme) moved to a slim top bar.
- **Full-width content**: removed the 1536px content cap, so the main area now uses the full width beside the sidebar.

## [0.5.0] - 2026-07-11

### Added
- **Fleet retransmission total + rate** on the Network Analytics header (events and events/GB across all pairs).
- **Latency tail metrics**: p99 alongside p50/p90/p95/min/max, plus a per-path p95 & jitter (p95−p50) ranking on the Latency tab.
- **Monitor reliability chips**: retransmission/timeout rate (events/GB) health chips on the monitor list cards.
- **Overview golden-signal strip**: a per-bucket fleet retransmission-rate / timeout-rate trend.
- **Correlation of RTT and retransmissions** (Pearson r) badge on the Reliability tab. The originally-planned per-category Workload-Insights RTT was dropped (the NFM WorkloadInsights API does not expose `ROUND_TRIP_TIME`) and replaced by this correlation.
- **Traffic concentration** scalars (normalized Shannon entropy, Gini, top-pair share) on the Dependencies tab.
- **Went-silent detection**: entities present in the prior window but zero in the current window, listed on the Movers tab.
- **Edge-health adjacency matrix** (green/amber/red by retransmission/timeout rate) with a metric/health toggle and legend on the Topology page.

### Changed
- Extract a shared `ratePerGb` helper and consolidate retransmission/timeout rate health thresholds (warn 5 / danger 10 events per GB), applied consistently across the monitor chips, topology health matrix, and network table.

## [0.4.0] - 2026-07-11

### Changed
- **Horizontal top-nav layout**: replace the left sidebar with a horizontal top navigation bar (brand + version + menu with a "More" overflow dropdown + language/theme/refresh controls), and constrain the main content to a centered `max-w-[1536px]` so wide monitors no longer stretch content edge-to-edge.

### Removed
- Left `Sidebar` and `Topbar` components. Their branding, version label, navigation, and controls now live in the new top-nav header.

## [0.3.0] - 2026-07-11

### Added
- **Network Analytics** menu (`/network`): Datadog-CNM-style aggregation from source scope to destination scope (service/namespace/subnet/AZ/VPC/category/monitor), a metric toggle (volume/throughput/retransmits/RTT), per-row sparklines, retransmit-rate health coloring, and drill-down.
- Reusable **FacetRail** and inline **Sparkline** components.

### Changed
- **Visual polish** toward a Datadog-dense aesthetic: refined tokens, card/table chrome, table density, and empty/loading states (light + dark).
- **Topology graph**: edges are now colored by connection health (retransmit rate) alongside throughput dashing, with a health legend and metric-aware edge width.
- Broaden entity search to also match instance IDs, monitor names, and VPC IDs.

### Fixed
- Reduce anomaly spike noise with a minimum-absolute-change floor (large spikes and threshold anomalies still fire).
- Fix a CategoryDonut legend overflow in narrow cards (dark mode).

## [0.2.0] - 2026-07-11

### Added
- **Alerts / Events** menu: live CloudWatch alarm states plus a derived event feed (NHI degradation, reliability breaches, collection gaps, retransmission/timeout spikes).
- **Search** menu: unified entity search across topology nodes, recent flows, and DNS names, with deep links to the relevant page.
- **Settings** menu: user-tunable thresholds (retransmission/timeout/cost/anomaly σ), default time range, monitor filter (persisted in localStorage), and an alarm-subscribe helper.
- **Cost Explorer** menu: billed cost grouped by cluster / namespace / category / monitor, monthly run-rate, savings recommendations, and a trend.
- **Anomalies** menu: baseline-deviation detection (threshold + window-over-window spike) with an overview anomaly badge.
- **Reports / Export** menu: Markdown / CSV / print export of the current network state, plus a CSV export button on the flows table.

### Changed
- Grant the app task role `cloudwatch:DescribeAlarms` (for the Alerts menu).

## [0.1.0] - 2026-07-11

### Added
- Insights hub **Efficiency & Cost-optimization** tab: billed vs free (inter-AZ/VPC/Region) traffic ratio, estimated monthly cost run-rate, top cross-AZ talkers, and a billed-cost trend.
- Insights hub **Reliability Scorecard / SLO** tab: per-monitor NHI availability %, retransmission/timeout rates, a composite 0-100 reliability score with status, an overall availability gauge, a breach timeline, and worst services.
- Insights hub **Top Movers** tab: entities whose data-transferred / retransmissions / timeouts changed most versus the prior window (window-over-window deltas with direction).
- **DNS tab deep-dive**: internal vs external query ratio, top NXDOMAIN sources, resolver-latency band, failure breakdown by rcode, and top query sources.

## [0.0.1] - 2026-07-10

### Fixed
- Fix a React hydration mismatch (#418) on `/flows`: the bucket list was seeded from `Date.now()` + `toLocaleTimeString` in a `useState` initializer, differing between the server render and client hydration. It now starts empty and fills client-side on mount.

## [0.0.0] - 2026-07-10

First full release: AWS Network Flow Monitor (NFM) Pod-to-Pod observability dashboard with an Amazon Bedrock AgentCore chatbot, plus the Phase 6 analytics enrichment.

### Added
- **Core dashboard (Phases 1 to 5)**
  - Overview page with NFM KPI tiles (data transferred, retransmissions, timeouts, RTT, Network Health Indicator), deltas, sparklines, top talkers, and CloudWatch deep links.
  - Flows, Paths, Monitors, Agents, and Diagnose pages backed by a DynamoDB collector pipeline (NFM top-contributor queries, agent/monitor status, hop-path data).
  - AgentCore-powered chatbot (floating chat + `/chat-popup` standalone window) with SSE streaming, MCP tooling, and AI diagnosis.
  - Cognito login, ko/en i18n with full key parity, SnowUI design tokens with light/dark themes, mobile layout (bottom tabs, safe-area handling).
- **Analytics enrichment (Phase 6)**
  - WhaTap-style force-directed topology graph (d3-force) with tier flow map, resource icons, tag filtering, and live legend.
  - 5-tab Insights hub (Cost, Reliability, Latency, Dependencies, DNS) over analytics aggregates, with lens filters and Sankey/Toplist/StatDelta widgets.
  - Per-monitor detail pages with metric explorer, NHI striped band, hop-path stepper, and per-chart CloudWatch view/alarm links.
  - Workload Insights page (`/workload`): per-metric top contributors by flow category.
  - Flow categories expanded from 3 to all 11 NFM `destinationCategory` values (added INTERNET, AWS_SERVICE, TRANSIT_GATEWAY, LOCAL_ZONE).
  - Chatbot rework: right-side drawer, syntax highlighting, follow-up chips, stop button, and code-copy.
  - Page enrichment: overview stat deltas + sparklines, flows aggregate strip, paths default content, agents coverage gauges + collection-cycle sparkline.
  - App version label in the sidebar, synced to this changelog via `app/src/lib/version.ts`.
  - DNS insights tab loading skeleton (no "logging disabled" flash during first load).

### Changed
- Bump `app/package.json` version to 1.0.0.

### Removed
- SnowUI footer attribution link from the app shell (the CC BY 4.0 design attribution remains in README.md).

[Unreleased]: https://github.com/whchoi98/nfm-dashboard/compare/v0.25.0...HEAD
[0.25.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/whchoi98/nfm-dashboard/releases/tag/v0.22.0
[0.21.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.16.1...v0.17.0
[0.16.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.2...v0.13.0
[0.12.2]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.0.1...v0.1.0
[0.0.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.0.0...v0.0.1
[0.0.0]: https://github.com/whchoi98/nfm-dashboard/releases/tag/v0.0.0

---

<a id="korean"></a>

# 한국어

이 프로젝트의 모든 주요 변경 사항은 이 파일에 기록됩니다.
이 문서는 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)를 기반으로 하며,
[Semantic Versioning](https://semver.org/spec/v2.0.0.html)을 따릅니다.

> 앱 UI에 표시되는 버전은 `app/src/lib/version.ts`의 `APP_VERSION`을 읽습니다. 이 값과 `app/package.json`을 이 파일의 최상단 항목과 동기화하여 유지합니다.

## [Unreleased]

## [0.25.0] - 2027-01-02

### Added
- 별 모양이 있는 위험 또는 주의 배지를 선택하면 AI 채팅에서 곧바로 분석을 시작합니다. 운영 홈, 알림, 이상 징후에서는 경고 문구를 눌러도 됩니다. 경고가 발생한 대상과 조회 범위, 확인된 측정값을 질문에 담습니다.
- 운영 홈, 네트워크, 이상 징후, 비용, 인사이트에서 조회 조건을 현재 탭에 저장해 다시 쓰거나 조회 링크를 복사할 수 있습니다.
- 이상 이력에서 대상, 담당자, ID로 검색하고 담당자가 없거나 반복 발생한 건을 골라 볼 수 있습니다. 조회 결과와 각 항목의 링크를 인수인계용으로 복사하거나 파일로 저장할 수 있습니다.

## [0.24.0] - 2027-01-02

### Added
- 운영 홈 상단의 건수를 선택하면 지금 확인할 항목으로 이동합니다. 조회에 실패하면 목록에서 다시 시도할 수 있습니다.
- 넓은 화면에서 운영 홈의 차트에 마우스를 올리면 같은 시점의 전송량과 재전송, 타임아웃 수치를 함께 볼 수 있습니다.

### Changed
- 운영 홈에서 핵심 지표와 추이 차트가 먼저 보입니다. 역할 탭은 선택에 따라 달라지는 요약과 순위 바로 위로 옮겼습니다.
- 상단에 검색창을 배치하고 밝은 화면과 어두운 화면에서 선택한 필터가 눈에 띄도록 바꿨습니다. 휴대폰에서는 필터와 더보기 메뉴를 두 열로 표시합니다.

## [0.23.0] - 2027-01-02

### Added
- 이상 징후 화면에 오류가 있는 모든 대상을 표시하는 차트가 생겼습니다. 가로는 전송량, 세로는 GB당 오류이고 기준이 선으로 나옵니다. 오류율이 높은 대상의 전송량이 많은지, 몇 MB뿐인지 바로 알 수 있습니다. 위험이나 주의 표시를 선택하면 상세가 열립니다.
- 클러스터 화면에서 클러스터마다 전송량을 작은 차트로 보여 주고, 최근 7일의 시간별 GB당 재전송을 색으로 표시합니다. 자료가 없는 시간은 빗금으로 표시해서 문제가 없던 시간과 구분합니다.
- 이상 이력 화면에서 이상마다 시작부터 마지막 발생까지를 시간 축 위의 막대로 표시합니다. 막대를 선택하면 그 이상이 열립니다.
- 운영 홈의 전송량 차트가 모든 모니터의 합을 한 선으로 표시하고 어제 같은 시간의 선을 함께 표시합니다. 7일 범위에서는 지난주와 비교합니다. 버튼으로 모니터별 선을 볼 수 있습니다.
- 네임스페이스처럼 항목이 많은 필터에서 검색할 수 있습니다.
- 왼쪽 메뉴를 아이콘만 남기고 접을 수 있습니다. 선택은 브라우저에 저장됩니다.

### Changed
- 모든 화면과 메시지가 대상을 같은 방법으로 판정합니다. Kubernetes 이름이 없는 서버는 모든 주소를 합쳐 한 대상으로 봅니다. 전에는 전송량이 적은 주소 하나가 운영 홈에서는 위험, 이상 징후에서는 주의로 나올 수 있었습니다.
- 이상 징후와 알림 화면은 대상마다 한 줄에 모든 신호를 모으고 클러스터별로 묶습니다. 알림 화면의 대상은 운영 홈의 목록과 같고, 확인하지 못한 클러스터가 있으면 이름을 알려 줍니다.
- 비용 화면과 인사이트의 비용, 효율 탭에 나오는 금액은 선택한 기간의 전송량을 한 달로 환산한 값입니다. 선택한 기간의 비용만 그대로 표시합니다. 전에는 대부분의 금액이 "0.01달러 미만"이었습니다.
- 운영 홈의 추이 차트를 핵심 지표 바로 아래로 옮겼습니다.
- 차트의 선을 서로 구분하기 쉽고 흰 배경에서 잘 보이는 색으로 바꿨습니다. 열 번째 선부터는 파선입니다.
- 흐름과 워크로드의 표는 50줄씩 보여 주고 열 이름이 화면에 남습니다. 긴 순위는 10줄을 먼저 보여 주고 버튼으로 나머지를 펼칩니다.
- AI 어시스턴트를 상단 바에서 엽니다. 버튼이 화면 끝의 값과 링크를 더 이상 가리지 않습니다.
- 메뉴의 간격을 줄여서 높이가 900픽셀인 화면에 모든 항목이 들어갑니다.

### Removed
- 선택한 기간의 비용에서 "주의" 같은 상태 표시를 뺐습니다. 기간의 길이와 관계없는 고정 금액으로 정한 상태였습니다.

### Fixed
- 3시간을 넘는 기간의 비용 추이가 1시간 값과 5분 값을 같은 눈금에 표시해서 최근 값이 떨어진 것처럼 보였습니다. 이제 모든 점이 한 달로 환산한 금액입니다.
- 운영 홈과 클러스터 화면의 전송량 선이 끝에서 떨어지지 않습니다. CloudWatch가 최근 5분의 값을 조금 늦게 완성하므로 차트는 값이 완성된 뒤에 표시합니다.
- 운영 홈의 추이 차트 하나에서 시각을 가리키면 다른 차트에도 같은 시각이 표시됩니다.
- 네트워크 분석의 필터에서 긴 네임스페이스 이름이 밖으로 나가지 않습니다.

## [0.22.0] - 2027-01-01

### Added
- 모든 EKS 클러스터의 DNS 값을 따로 볼 수 있습니다. 지금까지는 한 클러스터의 값만 있었습니다. 인사이트의 DNS 탭은 실패율, 쿼리 수, 응답 시간으로 모든 클러스터를 비교하고 어떤 로그로 집계했는지 표시합니다. 표에서 클러스터를 선택하면 그 클러스터의 값이 열립니다. 운영 홈과 AI 어시스턴트도 선택한 클러스터의 값으로 답합니다.
- CoreDNS 쿼리 로그가 없는 클러스터는 Route 53 Resolver 로그로 집계합니다. 이 로그에 없는 것(CoreDNS가 캐시로 답한 쿼리, 클러스터 내부 이름, 응답 시간)은 화면에 적습니다.

### Changed
- 모니터 화면은 다른 화면에서 클러스터를 선택했더라도 언제나 모든 클러스터의 모니터로 열립니다. 이 화면에서 선택한 클러스터는 이 화면에만 적용됩니다. 최근 1시간의 자료가 없는 모니터도 목록에 남고 자료가 없다고 표시합니다. 이전에는 0으로 표시하거나 목록에서 빠졌습니다.
- DNS 값은 최근 16분의 모든 쿼리를 셉니다. 이전에는 최근 로그 5,000줄만 읽어서 쿼리가 많은 클러스터에서는 몇 초 동안의 값이었습니다.
- DNS 실패율에서 Pod가 클러스터의 검색 도메인을 붙여 먼저 시도한 이름을 뺍니다. 이때의 NXDOMAIN은 정상입니다. 어디에도 없는 이름은 계속 실패로 셉니다.
- DNS 탭의 실패율 표시가 운영 홈과 같아졌습니다. 1%부터 주의, 5%부터 위험입니다.

## [0.21.0] - 2027-01-01

### Added
- 클러스터 메뉴가 생겼습니다. 모든 EKS 클러스터의 상태, 확인할 문제, 전송량, 재전송, 타임아웃, 왕복 시간, 노드 수를 한 표에서 비교합니다. 자료가 들어오지 않은 클러스터는 정상으로 표시하지 않고 자료가 없다고 알립니다.
- 운영 홈, 네트워크 분석, 토폴로지, 흐름, 인사이트, 모니터, 히스토리, 알림, 이상 이력, 이상 징후, 비용, 리포트에서 클러스터를 선택할 수 있습니다. 다른 메뉴로 옮겨도 선택이 유지됩니다. 목록에서 다른 클러스터의 문제가 빠지면 몇 건인지 알려 줍니다.
- 클러스터 8개를 수집하도록 준비했습니다. 지금까지는 1개만 수집했습니다. 각 클러스터는 모니터가 자료를 보내기 시작하면 화면에 나타납니다.
- AI 어시스턴트가 질문에 있는 클러스터 이름을 알아듣고 그 클러스터의 값으로 답합니다. 화면의 AI 분석은 그 화면에서 선택한 클러스터를 기준으로 합니다.

### Changed
- 클러스터가 여러 개이면 Pod와 서비스 이름 뒤에 클러스터를 붙입니다. 예를 들면 `shop/cart@icn-eks-01`입니다. 토폴로지는 네임스페이스 상자를 클러스터마다 따로 표시합니다.
- 운영 홈의 핵심 지표는 이 대시보드가 수집하는 모니터만 더합니다. 전에는 대시보드 밖에서 만든 모니터도 더했기 때문에 데이터 전송량이 처음에는 이전 버전보다 작게 표시되고, 수집하는 클러스터가 늘면 커집니다. 앞 절반 대비 증감에서는 수집을 막 시작했거나 멈춘 클러스터를 제외하고 그 이름을 알려 줍니다.
- 전송이 전혀 없는 기간에는 비용, 과금 비중, 집중도를 0이 아니라 빈 값으로 표시합니다.

### Fixed
- 두 클러스터에 이름이 같은 서비스가 있으면 하나로 더해서 한 클러스터의 오류가 다른 클러스터의 서비스에 나타났습니다. 이제 따로 셉니다.

## [0.20.0] - 2026-12-31

### Added
- 시스템 구조 화면의 하단에서 모든 구성 요소의 역할을 소개합니다. 화면 접속, 데이터 수집, 저장과 장기 보관, 이상 판정과 메시지, AI 분석으로 나누어 설명합니다.

### Changed
- 이상 징후, 네트워크 분석, 토폴로지, 운영 홈과 다른 분석 화면의 값이 새 수집 직후와 긴 기간에서도 훨씬 빨리 나타납니다. 전에는 수집이 끝날 때마다 처음 조회하는 사람이 전체 기간을 다시 읽는 동안 기다렸고 7일은 최대 16초가 걸렸습니다. 이제 가장 최근 몇 분만 새로 읽으며 값은 전과 같습니다.

### Fixed
- 시스템 구조 화면이 Athena를 히스토리 메뉴에서만 쓴다고 설명했습니다. 리포트도 Athena를 사용합니다.

## [0.19.0] - 2026-12-31

### Added
- 인사이트의 지연 탭에서 선택한 기간의 왕복 시간(RTT)을 모니터별로 최소, 중앙값, 95백분위와 함께 볼 수 있습니다. 전에는 흐름 데이터에 왕복 시간이 없어 탭이 비어 있었습니다. AI 어시스턴트도 같은 값으로 답합니다.
- 메뉴에서 로그아웃할 수 있습니다. 로그아웃하면 그 브라우저 탭의 채팅과 필터도 지웁니다.
- 로그인 화면에서 언어와 테마를 선택할 수 있습니다.

### Changed
- 인사이트, 이상 징후, 알림 화면이 비율의 주의와 위험을 운영 홈과 같은 기준값으로 판정합니다. 기준의 두 배를 넘고 화면에서 선택한 기간의 전송량이 10MB 이상일 때 위험이며, 이벤트가 5건 미만인 비율은 순위에서 뺍니다.
- 쿠버네티스 이름이 없는 서버는 인스턴스 ID로 표시합니다. 분석 화면 대부분은 주소도 함께 표시합니다.
- 경로에 있는 로드 밸런서와 게이트웨이는 긴 식별자 대신 이름으로, 구성 요소의 종류는 단어로 표시합니다.
- 질문에 여러 도구가 필요하면 AI 어시스턴트가 동시에 사용합니다. 시스템 구조 화면에서 도구마다 진행 상태를 볼 수 있습니다.
- 긴 화면을 스크롤해도 메뉴가 화면에 남아 있습니다.
- 흐름도, 면적 차트, 큰 연결 순위에서 이름이 서로 겹치지 않습니다. 순위는 연결마다 그 줄까지의 누적 비중을 표시하는 목록으로 바꿨습니다.
- 설정에서 아무 효과가 없던 항목 두 개를 뺐고, 알람 두 종류를 모두 구독하는 방법을 표시합니다.

### Fixed
- 메일 서비스가 메시지 하나를 거절해도 뒤의 메시지는 나갑니다. 거절된 메시지는 이상 이력에 보내지 못했다고 표시하고 알람을 울립니다.
- 삭제한 모니터의 이상은 하루 뒤에 종료됩니다. 전에는 계속 진행 중으로 남았습니다.
- 연결이 사라지면 양쪽 끝을 이상 한 건과 메시지 한 건으로 묶습니다.
- 포트가 보고되지 않은 흐름을 포트 0으로 표시하지 않습니다. 그 전송량은 의존성 탭에서 볼 수 있고 히스토리에서는 포트 칸을 비워 둡니다.
- 주소가 여러 개인 서버는 모든 주소의 전송량을 더해 판정합니다. 전에는 위험인 문제가 주의로 표시될 수 있었습니다.
- 히스토리 화면이 잘못된 입력을 화면 언어로 설명합니다.
- 알림 화면에서 이상 감지의 알람도 볼 수 있습니다.

### Security
- 알려진 취약점이 있는 패키지 다섯 개를 갱신했습니다. 운영 중인 대시보드에서 악용할 수 있는 것은 없었습니다.

## [0.18.0] - 2026-12-31

### Added
- 새 메뉴 "이상 이력"이 네트워크 문제를 400일 동안 보관합니다. 언제 시작하고 끝났는지, 몇 번 다시 나타났는지, 시작할 때의 수치가 얼마였는지 볼 수 있습니다. 지금까지는 문제가 끝나고 한 시간이 지나면 대시보드에서 찾을 수 없었습니다(ADR-021).
- "위험" 상태의 문제를 메일로 보낼 수 있습니다. 메시지에는 문제가 있는 곳, 크기, 먼저 확인할 것과 AI 1차 분석, 링크가 있습니다. 짧은 문제와 급증은 이유와 함께 기록만 합니다. 관리자가 켜기 전에는 메시지를 보내지 않습니다.
- 이상을 맡고, 메모를 쓰고, 알고 있는 문제로 최대 30일까지 표시할 수 있습니다. 누가 무엇을 확인하는지 모두 볼 수 있습니다.
- 운영 홈의 "지금 확인할 것" 목록에서 언제부터 위험했는지와 담당자를 볼 수 있습니다.
- 시스템 구조 화면에 수집을 판정하는 부분과 메시지를 보내는 부분을 추가했습니다.
- 수집이 멈추면 알람이 울립니다. 전에는 수집기가 실행되어 실패한 경우만 알 수 있었습니다.
- AI 답변마다 사용한 토큰 수를 로그에 남기므로 날짜별 비용을 조회할 수 있습니다(ADR-020). 질문과 답변의 내용은 기록하지 않습니다.

### Changed
- 로그인하면 열려던 화면으로 이동합니다. 전에는 항상 운영 홈으로 갔습니다.
- 도구를 많이 쓰는 질문의 비용이 25~50% 줄었습니다. 앞에서 이미 보낸 프롬프트를 캐시에서 읽습니다.
- 릴리스 직후 만들어진 대시보드 서버를 적어도 1시간 동안 옮기지 않습니다. 배포한 뒤 첫 화면이 두 번 느려지지 않습니다.

### Fixed
- 도구가 응답하지 않아도 답변이 멈추지 않습니다. 65초가 지나면 AI 어시스턴트가 그 도구 없이 답변을 계속합니다.

### Security
- 컨테이너 이미지에 대시보드 실행에 필요한 파일만 있습니다. 검사에서 이전 이미지는 알려진 취약점이 78건이었고 새 이미지는 0건입니다.

## [0.17.0] - 2026-12-31

### Added
- 모든 화면의 상단 바에 사용 중인 버전이 나옵니다. 좁은 화면에서도 보입니다. 버전을 누르면 릴리스 정보가 열리고, 버전을 고르면 그 버전에서 추가, 변경, 수정, 제거된 내용을 한국어나 영어로 볼 수 있습니다. 버전마다 주소가 있습니다(`/releases?v=0.16.0`).
- 개요, 네트워크, 분석, 운영, 비즈니스 메뉴의 화면 제목 옆에 "AI 분석" 버튼이 있습니다. 누르면 화면에서 고른 필터로 그 화면의 내용을 질문합니다. 수치가 먼저 나오고 원인과 확인할 내용이 보통 10초에서 15초 안에 이어집니다(ADR-019).
- AI 어시스턴트가 토폴로지, 이상 징후, 에이전트, 상위 기여자, 스코어카드, 리포트를 그 화면의 수치로 설명합니다. 전에는 모든 도구를 써야 해서 30초쯤 걸렸습니다.

### Changed
- 시스템 구조 화면의 AWS 서비스를 공식 아이콘으로 표시합니다. 문제가 있는 서비스도 아이콘을 유지하고 모서리에 경고 표시가 붙습니다.
- 시스템 구조 화면에서 Decider를 "Decider - Strands v2 (Gemma 4)"로 표시하고 AI 모델 아이콘을 붙였습니다.
- 왼쪽 메뉴 맨 아래에 있던 버전 표기를 옮겼습니다. 전에는 페이지 끝까지 내려야 보였고 휴대폰에서는 나오지 않았습니다.

### Fixed
- 메뉴나 링크로 연 화면이 맨 위부터 나옵니다. 전에는 앞 화면을 내려 본 만큼 내려간 위치에서 열렸습니다.

## [0.16.1] - 2026-12-31

### Added
- 채팅에 직접 입력한 질문도 수치를 먼저 보여 줍니다. 전용 GPU 노드의 Strands Decider가 질문의 분석 종류를 정하며 중앙값으로 206밀리초가 걸립니다. 1초 안에 답하지 않거나 확신이 낮으면 전과 같이 모든 도구로 답합니다(ADR-018).
- 이를 위한 `NfmDash-Decider` 스택, `k8s/decider.yaml`, `scripts/deploy-decider.sh`, 런북을 추가했습니다. 노드 비용은 사용량과 관계없이 한 달에 약 1,695달러입니다.
- Decider가 계속 답하지 않으면 알리는 `nfm-dashboard-decider-fallback` 알람을 추가했습니다.

## [0.16.0] - 2026-12-31

### Added
- AI 어시스턴트가 수치를 먼저 보여 줍니다. 추천 질문이나 "AI에 질문" 버튼으로 물으면 대개 1초 안에 답변 위에 표가 나옵니다. 값은 해당 화면과 같고 그 화면으로 가는 링크가 있습니다. 여러 클러스터에서 실행되는 워크로드는 합산한 값과 클러스터별 값을 토폴로지의 상태와 함께 보여 줍니다. 이어서 그 수치를 다섯 문장 이내로 설명합니다. 질문 20개로 측정한 답변 완료 시간은 중앙값 4.9초이며 전에는 평균 33.6초였습니다(ADR-016).
- 이런 답변 아래의 "자세히 분석"은 같은 질문을 모든 도구로 다시 답합니다.
- 저장한 대화의 Markdown과 HTML에 수치 표가 들어갑니다.
- 시스템 구조 화면에 질문이 처리된 경로가 나옵니다. 분석 종류를 어떻게 정했는지와 수치를 계산했는지를 표시합니다.
- 직접 입력한 질문의 분석 종류를 정하는 Strands Decider를 지원합니다. 아직 연결하지 않았고 `DECIDER_URL`이 없으면 직접 입력한 질문은 전과 같이 모든 도구로 답합니다.

### Changed
- AI 어시스턴트도 열려 있는 화면의 임계값과 같은 기준으로 판단합니다. 재전송이나 타임아웃이 5건보다 적으면 문제로 보지 않고 전송량이 적으면 비율 대신 건수로 판단합니다.
- 수치가 나온 답변 다음에 직접 입력한 질문은 그 수치의 기간과 필터를 이어서 씁니다. 화면의 필터를 바꾸거나 지금 상태 또는 전체를 물으면 화면의 값을 다시 씁니다.

## [0.15.0] - 2026-12-31

### Added
- 주간 회의와 월간 보고에 쓰는 리포트를 만들었습니다. 끝난 한 주, 한 달 또는 최대 31일의 기간(한국 시간)을 전체나 네임스페이스 하나의 범위로 집계하고 바로 앞 기간과 비교합니다. 문장으로 쓴 요약과 조치 항목(최대 15개)이 먼저 나옵니다. 조치 항목은 기준을 넘은 통신, 타임아웃이 계속된 통신, 전송량이 3배로 늘거나 절반으로 준 통신, 비용이 가장 많이 늘어난 통신이며 시작과 마지막 시각, 확인할 화면 링크가 있습니다. 이어서 전송량, 신뢰성, 비용을 일별 차트와 표로 보여 주고 부록에 데이터가 얼마나 모였는지와 모니터가 보는 범위를 적습니다(ADR-017).
- 리포트 주소에 기간과 네임스페이스가 있어 링크를 열면 같은 문서가 다시 나옵니다. 쪽 번호가 있는 A4 PDF와 Markdown으로, 표는 각각 CSV로 저장합니다.
- 이 리포트를 반환하는 `GET /api/reports/period`를 추가했습니다.
- 히스토리 화면이 링크의 날짜와 네임스페이스를 읽습니다. 조회는 지금처럼 버튼으로 시작합니다.
- 리포트의 e2e 테스트를 추가했습니다.

### Changed
- 재전송이나 타임아웃이 5건보다 적으면 어느 화면에서도 주의나 위험으로 표시하지 않고 모니터의 신뢰성 점수도 낮추지 않습니다. 전에는 전송량이 10 MB에서 100 MB 사이일 때 재전송 1건으로도 위험이 되었습니다. 표에는 측정한 비율을 그대로 보여 줍니다.
- 알림 화면과 신뢰성 탭의 심각도를 운영 홈과 맞췄습니다. 기준의 두 배를 넘으면 위험입니다. 전에는 알림 화면이 모든 초과를 주의로, 신뢰성 탭이 모든 초과를 위험으로 표시했습니다.
- 변화 탭에서 오류가 늘어난 서비스와 통신이 끊긴 서비스를 위험이 아니라 주의로 표시합니다. 오류가 없어진 서비스에는 표시를 붙이지 않습니다.

### Removed
- 최근 60분 리포트와 그 주소 `/api/reports`를 삭제했습니다. 최근 1시간은 운영 홈과 알림에서 봅니다.

## [0.14.0] - 2026-12-31

### Added
- 토폴로지를 위치가 고정된 지도로 다시 만들었습니다. 네임스페이스마다 상자가 있고 EC2 노드와 AWS 서비스 및 외부 주소에도 상자가 하나씩 있으며 카드 하나가 워크로드 하나입니다. 위치는 날이 바뀌어도 같고 정상은 회색이며 문제는 색, 기호, 단어로 표시합니다. 지도에는 가장 큰 연결 20개와 문제가 있는 연결을 모두 표시하고 확인할 연결은 옆에 목록으로 보여 줍니다. 카드나 연결을 선택하면 상세 정보와 함께 흐름, 네트워크, AI 어시스턴트로 가는 링크가 나옵니다(ADR-014).
- 이 지도의 API `GET /api/topology/map`을 추가했습니다. 다른 분석 화면과 같은 기간(최대 7일)과 필터를 받습니다.
- 대시보드를 컴퓨터와 휴대폰에 앱으로 설치할 수 있습니다. 설정 화면이나 브라우저에서 설치합니다. 연결이 끊기면 안내를 표시하며 화면과 조회 결과는 저장하지 않습니다(ADR-015).
- 토폴로지와 앱 설치의 e2e 테스트를 추가했습니다.

### Changed
- 모든 글자에 나눔스퀘어 OTF를 씁니다. 글꼴 파일은 앱에 들어 있습니다.
- 모든 화면을 한 가지 형식으로 정리했습니다. 위에는 제목, 설명 한 문장, 버튼이 있고 카드는 한 종류이며 차트 밖의 글자는 12px 이상입니다. 상태 표시는 문제가 있는 곳에만 쓰고 목록의 줄은 상자 대신 선으로 나눕니다. 로딩, 데이터 없음, 실패는 같은 높이에서 각자의 문구로 알립니다.
- 날짜와 숫자는 앱에서 선택한 언어를 따릅니다. GB당 비율은 모두 소수점 한 자리로, 천 단위는 구분 기호로 표시하고 1센트보다 작은 비용은 말로 표시합니다. CSV 파일의 숫자는 그대로입니다.
- 홈과 인사이트 "변화" 탭의 서비스별 증감을 변화량 막대로 그립니다. 이전 값과 현재 값을 잇던 화살표는 대부분의 서비스에서 1픽셀보다 짧았습니다. 앞부분이 같은 이름은 끝부분을 표시합니다.
- 지표 카드에서 작은 추세선을 뺐고 채팅 버튼이 화면 끝의 내용을 가리지 않습니다.
- 로그인 화면에는 메뉴, 상단 바, 채팅이 없습니다.
- 증감에는 무엇과 비교한 값인지 표시하고 이상 징후와 알림 목록에는 값과 기준을 함께 표시합니다.
- 에이전트 화면은 두 비율과 최근 수집을 카드 하나에 모았습니다. 데이터를 읽지 못하면 0 대신 읽지 못했다고 표시합니다.
- 다크 테마에서 인쇄해도 리포트가 흰 바탕에 어두운 글자로 나옵니다.
- 토폴로지 매트릭스의 행 이름에서 `ip:`, `pod:` 같은 접두어를 뺐습니다.
- 흐리거나 작은 글자, 대문자 라벨, 불필요한 그림자가 화면에 다시 들어오지 않도록 테스트로 확인합니다.

### Removed
- 토폴로지의 힘 기반 그래프와 그 패키지, 카드 끌어 옮기기, AZ와 클러스터별 묶기, 작은 전송량을 숨기는 슬라이더를 없앴습니다.

### Fixed
- 오류나 중지로 끊긴 AI 어시스턴트 답변이 완성된 답변처럼 보이던 문제를 고쳤습니다. 끊겼다는 안내를 답변 아래에 표시합니다.
- 5분마다 약 2분 동안, 3시간 이하의 합계와 비교에 아직 수집되지 않은 5분 구간이 포함되던 문제를 고쳤습니다. 그동안 모든 서비스가 직전 1시간보다 약 8%, 15분 비교에서는 33% 줄어든 것처럼 보였습니다. 이제 마지막으로 끝난 수집까지의 값으로 계산합니다.
- 토폴로지를 읽지 못하면 경로 화면에 "불러오는 중"이 계속 표시되던 문제를 고쳤습니다.
- 워크로드 표의 값 열이 순위 옆에서 잘리던 문제를 고쳤습니다.

## [0.13.1] - 2026-12-30

### Fixed
- 서비스 이름이 없는 통신 상대가 네트워크 화면(서비스와 네임스페이스 단위), "지금 확인할 것", 알림, 이상 징후, 인사이트, 리포트에서 빈칸이나 "-/-"로 표시되던 문제를 고쳤습니다. 수집기는 없는 이름을 빈 문자열로 저장하는데 앱이 이를 이름으로 취급했습니다. 이제 Pod 이름을 표시하고 기록된 이름이 없으면 "알 수 없음"으로 표시합니다.
- 알림과 이상 징후의 수치가 한국어 화면과 한국어 리포트에서도 영어 문장으로 표시되던 문제를 고쳤습니다. 화면이 선택한 언어로 문장을 만듭니다.
- 전송량 추이의 `INTER_AZ` 같은 범주 코드, 의존성 탭의 "unknown", 가용성 게이지의 상태를 선택한 언어로 표시합니다.
- 설정 화면이 어떤 설정이 다른 화면에 반영되는지 정확히 설명합니다. 기본 조회 기간은 이미 기간을 선택하는 화면에 적용되는데도 화면 표시용이라고 안내했습니다.

### Changed
- 앱의 모든 문구를 한국어와 영어로 다시 다듬었습니다. 같은 대상은 한 가지 말로 부르고 문구 안에 가운뎃점, 줄표, 화살표, 이모지와 광고 문구를 쓰지 않습니다. 메뉴 "플로우"는 AWS 콘솔과 같은 "흐름"으로, "카테고리"는 "범주"로, 심각도는 "위험"과 "주의"로 바꿨고 화면 제목은 메뉴 이름과 같습니다.
- 화면 소개는 두 줄짜리 상자 대신 한 문장으로 표시합니다.
- 챗봇, 진단, 후속 질문이 같은 문장 규칙을 따릅니다. 결과를 먼저 쓰고 군더더기와 장식을 쓰지 않습니다.
- 두 언어의 문구가 이 규칙을 지키는지, 키와 자리표시자가 같은지 테스트로 확인합니다.

## [0.13.0] - 2026-12-30

### Added
- 새 메뉴 "시스템 구조"(`/system`)를 홈 바로 아래에 추가했습니다. 대시보드를 이루는 AWS 서비스를 그림으로 그리고 그 위에 수집, 화면 조회, AI 질문의 세 흐름을 표시합니다. 단계마다 상태와 값, 값을 가져온 곳과 시각을 적고 그림 아래 목록에서 같은 내용을 글자로 보여 줍니다.
- 수집 상태는 버튼을 누르지 않아도 표시합니다. 마지막 수집 뒤 지난 시간, 조회 수와 행 수, 보관 상태, 최근 수집 24건의 날짜와 공백을 볼 수 있습니다. 실패한 조회가 있거나 15분 넘게 수집이 없으면 지연으로 표시합니다. 읽지 못한 값과 120초보다 오래된 응답은 정상으로 표시하지 않고 "확인할 수 없음"으로 표시합니다. 탭이 다시 보이면 바로 조회합니다.
- "요청 보내기"는 화면 조회 한 번을 측정합니다. 네트워크, 서버, DynamoDB, CloudWatch에서 걸린 시간과 Pod의 메모리에 데이터가 남아 있었는지를 표시합니다. 수집 기록과 흐름의 시간을 따로 재므로 흐름이 캐시에 있어도 느린 DynamoDB가 드러납니다.
- "질문 보내기"는 준비된 질문 세 개 중 하나를 어시스턴트에게 보냅니다. 지금 하는 일, 도구별 결과와 시간, 전체 시간을 표시합니다. 도구가 실패한 경우와 Gateway가 호출을 전달하지 못한 경우를 구분하며 45초 동안 아무것도 오지 않으면 질문을 끝냅니다. Amazon Bedrock을 호출해 비용이 발생하며 버튼 옆에 이 사실을 적었습니다. 진행 중인 질문은 중지할 수 있습니다.
- 단계를 차례로 재생할 수 있고 모든 기능을 키보드로 쓸 수 있습니다. 운영체제에서 움직임 줄이기를 설정하면 아무것도 움직이지 않습니다.
- `GET /api/system`과 `GET /api/system/trace`를 추가했습니다. `/api/ai`는 이벤트 `tools_ready`와 `tool_end`를 더 보냅니다. 채팅은 이 이벤트를 무시하고 이전과 같이 동작합니다.
- 이 페이지의 e2e spec 두 개를 추가했습니다.

### Fixed
- 채팅과 시스템 구조의 중지가 이제 서버의 작업도 끝냅니다. 답변을 기다리는 사람이 없다는 것을 앱이 알게 되면 진행 중인 Bedrock 호출을 닫고 모델 호출, 도구 호출, 후속 질문을 새로 시작하지 않습니다. 지금까지는 답변이 완성될 때까지 서버가 계속 작업했습니다.

## [0.12.2] - 2026-12-30

### Fixed
- 클러스터 안의 통신을 두 번 세던 문제를 고쳤습니다. VPC 전체 모니터는 클러스터 모니터의 통신도 함께 보는데 앱이 두 보고를 더했습니다. 이제 흐름을 더하는 모든 화면에서 한 번만 셉니다. AZ 내부, AZ 간, VPC 간의 전송량, 재전송, 타임아웃, 비용은 이전 버전의 절반으로, 미분류는 절반 정도로 표시됩니다. S3는 몇 퍼센트 줄고, 한 모니터만 보고하던 DynamoDB는 바뀌지 않습니다. 토폴로지의 상태 매트릭스도 같은 방식으로 고쳤습니다.
- 홈과 리포트의 CloudWatch 지표에서, VPC 모니터의 값이 같거나 크면 그 안에 포함된 클러스터 모니터를 더하지 않습니다.
- 토폴로지 스냅샷은 두 보고를 더하지 않고 큰 값을 씁니다. 이 부분은 새 수집기를 배포해야 적용됩니다.
- 플로우 목록에서 Pod와 서비스 이름이 없는 엔드포인트가 빈칸으로 보이던 문제를 고쳤습니다. 인스턴스 ID나 IP 주소를 표시합니다.
- 어시스턴트가 모니터의 값을 더하지 않도록 범위가 겹친다는 사실을 알려 줍니다.

### Changed
- "모니터별 비용"에 더한 값이 전체보다 클 수 있다는 안내를 표시합니다.

## [0.12.1] - 2026-12-30

### Added
- 채팅창 크기를 조절할 수 있습니다. 가장자리(새 창에서는 모서리)를 끌거나, 손잡이에서 방향키를 쓰거나, 확대와 축소 버튼을 누릅니다. 크기는 브라우저에 기억합니다. 작은 화면에서는 지금처럼 전체 화면으로 표시합니다.
- 답변 하나와 그 질문, 또는 대화 전체를 Markdown이나 HTML 파일로 저장할 수 있습니다. HTML 파일은 인터넷 연결 없이 열리고 외부 자원을 불러오지 않습니다.
- 답변을 기다리는 동안 현재 단계와 지난 시간을 초 단위로 표시합니다. 도구 실행이 끝나면 "조회 결과 분석 중"으로 바뀝니다.

### Changed
- 3시간을 넘는 범위에서 화면에 쓰지 않는 네트워크 경로 정보를 읽지 않고, 이런 조회는 Pod마다 정해진 수만큼만 동시에 실행합니다. CPU 2개 환경에서 캐시 없는 7일 비용 조회가 12.3초에서 6.0초로, 메모리는 893MB에서 293MB로 줄었습니다.
- `next`를 16.2.10에서 16.4.6으로 올렸습니다. `npm audit`에 `next` 취약점이 더 이상 나오지 않습니다.

### Fixed
- 7일 조회가 같은 Pod의 다른 요청을 지연시키지 않습니다. 같은 시험에서 그동안 `/login`이 기다린 최대 시간이 5.6초에서 0.2초로 줄었습니다.
- 도구를 쓰는 답변도 조금씩 이어서 표시합니다. 요청이 도구 결과로 끝나면 Amazon Bedrock이 답변을 모아 두었다가 마지막에 한꺼번에 보내던 문제입니다.
- 도구를 쓰는 중간에 어시스턴트가 쓴 문장과 본 답변을 다른 문단으로 나눕니다. 그래서 바로 뒤에 오는 제목이 제목으로 표시됩니다.
- 연결이 중간에 끊기면 채팅과 진단 화면이 계속 기다리지 않고 오류를 표시합니다.
- 어시스턴트가 마지막 단계(8번째)까지 도구만 호출하면 "확인해 보겠습니다" 같은 문장을 답변으로 보여 주지 않고 오류를 표시합니다.
- 답변에 `1~2`와 `3~4` 같은 범위가 있을 때 가운데 글자가 취소선으로 바뀌지 않습니다.

## [0.12.0] - 2026-12-30

### Added
- `/`의 개요 화면을 운영 홈으로 교체. 관점 탭(인프라, 네트워크, 쿠버네티스)마다 요약과 순위 세 개를 표시하고 고른 관점은 `?view=`와 브라우저에 남음.
- 홈의 "지금 확인할 것": 최근 1시간을 직전 1시간과 비교한 신호(설정의 임곗값과 σ, 전송량 미관측, 복합 조건), CloudWatch 경보, 상태가 나빠진 모니터를 표시. 비율과 증감 신호는 두 시간 중 한 시간이라도 10 MB 이상 전송한 대상만 표시. 전송량이 몇 MB이면 재전송 1건만으로도 GB당 임곗값을 넘기 때문. 줄마다 원인 보기와 "AI에 질문" 버튼이 있으며 질문은 채팅 입력란에 채우기만 하고 보내지 않음. 수집 지연과 조회 실패는 "확인할 항목이 없습니다"와 구분해 표시.
- 홈의 핵심 지표 네 개와 전송량 추이가 선택한 기간(15분에서 7일)을 따름.
- 빠른 이동(`Ctrl+K`, `Cmd+K` 또는 상단 버튼) 추가. 어느 화면에서나 메뉴와 네트워크 대상을 검색.
- 상단 막대에 마지막 수집 시각을 표시하고 15분 넘게 새 수집이 없으면 지연을 알림.
- 홈에 AZ 간 전송량 히트맵, 홈과 Insights 증감 탭에 서비스별 직전 값과 현재 값을 비교하는 차트 추가(`ztd-charts` 0.14.0).
- 조회 API 추가: `/api/kpis`, `/api/home`, `/api/attention`, `/api/status`. `/api/alerts`는 읽지 못한 CloudWatch 소스를 `unavailable`로, 두 창의 비교 여부를 `compared`로 알리고 `/alerts`가 둘 다 표시.

### Changed
- 기간, 네임스페이스, 범주 선택이 운영 홈, Insights, 네트워크, 비용, 이상 징후 사이에서 유지되며 초기화 버튼을 제공. 필터 막대는 태블릿과 데스크톱 폭에서만 스크롤 중 위에 고정.
- 서버가 선택한 언어(쿠키 `nfm-lang`)로 첫 화면을 그려 영어 사용자에게 한글이 먼저 보이지 않음. 첫 방문은 브라우저 언어를 따르고 테마를 고르기 전에는 OS 테마를 따름.
- 지표 타일과 요약 카드의 주의, 심각 상태를 색과 함께 아이콘과 글자로 표시.
- 모든 기간에서 두 창 모두 구간의 80% 이상이 있을 때만 비교. 3시간 이하의 현재 창은 수집 중인 마지막 bucket 하나가 없어도 비교. 그렇지 않으면 홈 목록과 이상 징후 화면은 임곗값 신호만 남기고(3시간을 넘는 이상 징후는 표시하지 않음), 이상 징후 화면, Insights 증감 탭, `/alerts`는 데이터가 부족하다고 표시. 이때 `/alerts`에는 급증 이벤트가 없음.
- 홈의 "확인할 항목이 없습니다"는 모두 읽었을 때만 표시. 마지막 수집의 쿼리가 실패했거나 최근 1시간이 비었거나 두 시간을 비교하지 못하면 표시하지 않음. 실패한 쿼리, 아직 읽는 중인 경보, 목록에 적용되지 않는 범주 필터를 알림.
- 가용성 값이 없는 모니터는 정상으로 세지 않고, 값이 없으면 신뢰성 점수를 표시하지 않음.
- 전송량 KPI에 5분 평균, 핵심 지표와 전송량 추이에 전체 네임스페이스 기준, 임계값 초과 수에 기준, DNS 카드에 집계 시각을 표시.
- 화면은 현재 필터의 데이터만 표시하고 응답 전에는 불러오는 중으로 표시.
- NFM CloudWatch 조회를 화면 사이에 공유하고 30초 동안 보관.
- 운영을 ECS Fargate에서 EKS Pod 2개로 옮겼습니다. CloudFront는 VPC Origin과 `icn-vpc-01`의 내부 ALB를 거쳐 Pod에 연결합니다(ADR-012). 배포판과 기존 주소는 그대로이고 공식 주소는 `nfm.whchoi.net`이며, ALB 경보는 새 ALB를 봅니다. 새 이미지는 `scripts/deploy-eks.sh`로 배포합니다.
- AI 채팅, 진단, 후속 질문의 모델을 Claude Sonnet 5.6으로 변경하고 effort를 명시(`medium`, 후속 질문은 `low`), 폴백 모델은 Claude Sonnet 5.5로 변경. 채팅 툴 루프가 추론 블록을 툴 결과와 함께 되돌려 보냄.

### Removed
- 요약 카드 6개가 있던 개요 화면과 `GET /api/overview` 삭제. 이 API를 호출하던 스크립트는 `/api/kpis`와 `/api/home`을 사용.

### Fixed
- 상단 새로고침 버튼이 주기적으로 조회하는 화면을 다시 조회하도록 수정. History와 Search는 각 화면의 입력으로만 다시 조회.
- `/anomalies`의 건수 타일이 심각 항목이 없는 종류는 주의로 표시하도록 수정.
- 검색 결과에서 Pod를 고르면 Flows 화면에 그 Pod 필터가 적용되도록 수정.
- 후속 질문 요청에서 Sonnet 5.x가 거부하는 `temperature` 제거. 본문 없는 응답(예: 거절)은 빈 메시지 대신 오류로 표시.

## [0.11.0] - 2026-07-15

### Added
- 시간 단위 rollup 계층 추가: 수집기가 매 시간 마감 후 시간 단위 HFLOW row(동일 아이템 형태, 카운터 합산, RTT 평균, 모니터/메트릭/카테고리별 top-200, 15일 TTL)를 기록하고 최초 배포 시 최근 7일을 자동 백필; 3시간 초과 lens 조회는 마감된 시간 rollup + 실시간 5분 tail을 조합해 사용. 콜드 24시간 조회를 쿼리 약 1,440회에서 약 180회로, 7일 조회를 약 840회로 절감 (ADR-009).
- lens 페이지의 7일 인터랙티브 범위 복원. 기존 24시간 상한을 대체 (ADR-008).
- aws-rum-pipeline 연동 RUM(Real User Monitoring): `RumProvider`가 자체 호스팅 SDK를 로드해 모든 이벤트에 `appName: nfm-dashboard`를 스탬핑 (페이지뷰, SPA 체류시간, Core Web Vitals, JS 에러). `scripts/build-push.sh` 실행 전 `NEXT_PUBLIC_RUM_*` export 시에만 활성화 (Docker build args).
- 이상 징후 상세 패널: `/anomalies`에서 행을 선택하면 엔티티 상세(지표, 현재값 대비 베이스라인, 초과분, 심각도)와 동작하는 딥링크를 갖춘 우측 슬라이드오버 표시. `/topology?focus=<ns/name>`은 해당 노드를 포커스, `/network?ns=<namespace>`는 네임스페이스 facet을 프리셋; 패널은 폴링으로 실시간 갱신되며 이상 징후 해소 시 자동 닫힘 기능 추가.
- `/reports` 리포트 개선: 스타일드 `ReportDocument`가 비용 산정 근거 블록(AZ 간 전송 요율, 청구 카테고리, 월 예상 run-rate)을 앞세우고 KPI 타일, 카테고리별 비용 표, 상위 트래픽, 이상 징후를 렌더링하며 Download PDF 버튼(브라우저 print-to-PDF) 추가. `.md`/`.csv` 다운로드 유지.
- 네트워크 분석 `port` 목적지 스코프(G1): source-to-destination 매트릭스가 목적지 측을 target port로 집계하며 잘 알려진 포트(HTTPS, DNS, PostgreSQL 등) 라벨링 추가.
- DNS resolver 비교(G3): 수집기가 소스별 DNS 통계(`bySource`, CoreDNS vs Route53 Resolver: p50/p95 지연, 실패율, 샘플 수)를 집계하고 Insights DNS 탭이 resolver 비교 패널을 렌더링. Route53 Resolver 쿼리 로그에 지연 샘플이 없으면 조작된 0 ms 대신 "데이터 없음" 표시.
- `/alerts` 복합 조건 뷰(G5): 동시에 2개 이상 신호(높은 재전송률 및 윈도우 대비 큰 트래픽 급감)를 위반한 서비스 엔티티를 나열하는 대시보드 하이라이트 추가. CloudWatch 알람이 아닌 앱 측 신호.
- 페이지별 소개 박스: 17개 사이드바 페이지 각각의 제목 아래에 개요/기능 설명 박스 표시. 공유 `PageIntro` 컴포넌트와 한/영 문구를 사용.

### Changed
- 미들웨어가 프로덕션에서도 명시적 `AUTH_DISABLED=1`을 허용. `authDisabled` CDK 컨텍스트로만 주입 (기본 OFF, 로그인 강제). 설정 시 Cognito 세션 게이트만 스킵되며 `x-origin-verify` CloudFront 경계와 Cognito 리소스는 어느 경우든 유지 (ADR-005). `scripts/smoke.sh`/e2e는 `E2E_AUTH_DISABLED`로 토글을 미러링.
- flows/lens 캐시를 수집기 사이클에 정렬: 캐시된 윈도우와 계산된 lens 응답(`cachedLens`, 순수 flow-lens 라우트 8개에 적용)이 수집기가 새 사이클을 기록하거나 5분 버킷 그리드가 넘어갈 때까지 유효. 사이클 사이 폴링은 메모리에서 응답 (측정값: `/api/network?buckets=72`는 4.5초에서 0.02초로, `/api/anomalies?buckets=288`은 40초에서 0.13초로 단축, warm), 새 데이터는 사이클 기록 후 ~15초 내 반영. 단일 태스크 토폴로지에서 ElastiCache Serverless는 검토 후 미채택 (ADR-007).
- 인터랙티브 lens 시간 범위를 24h로 상한 (`MAX_BUCKETS` 288): 수집기 사전 집계(rollup) 도입 전까지 7d 옵션을 lens 페이지에서 제거. 7d+ 조회는 Athena 기반 `/history` 페이지가 담당 (ADR-008). 레거시 `?buckets=2016` 요청은 288로 클램프, 저장된 7d 기본 범위는 1h로 폴백. (0.11.0 개발 중의 임시 조치; 같은 릴리스의 hourly rollup 계층으로 대체, ADR-009.)
- 앱 태스크를 4096 MiB로 증설 (`NODE_OPTIONS=--max-old-space-size=3072` V8 힙 상한 포함) 및 ALB 타깃 그룹 `unhealthyThresholdCount`를 5로 상향. 느린 콜드 24h 윈도우 계산 도중 태스크가 사살되지 않도록 조치.

### Fixed
- 프로덕션 502/504 장애 (2026-07-14): 분석 부하에서 2 GB 태스크가 OOM으로 사살(exit 137)되던 문제. DynamoDB 버킷 쿼리 fan-out이 SDK 기본 50소켓 agent에 수백 요청을 큐잉(전 메뉴 지연)하는 동안 다일(multi-day) 원시 flow 윈도우가 힙을 채움. 512소켓 keep-alive agent, `getFlowsWindowPair`의 공유 윈도우 캐시 합류 + 양쪽 half 단일 동시성 풀, settle 기준 캐시 축출, 4096 MiB 태스크로 수정.
- CPU 크래시 루프 (2026-07-15): 7d lens 뷰 콜드 조회가 1 vCPU 태스크에서 수 분간 동기 fetch+집계를 실행해 이벤트 루프를 블록, ALB 헬스체크가 태스크를 사살하고 인프로세스 캐시가 함께 소실되어 브라우저 폴링이 교체 태스크에 동일한 콜드 계산을 즉시 재유발하던 문제. 임시 24h 상한(같은 릴리스의 hourly rollup으로 대체)과 위의 헬스체크 완화로 수정.
- 간헐적 로그인 실패("첫 시도 실패, 재시도 성공"): 동시 `/api/auth/login` 호출(인증 재활성화 후 남은 stale 탭, 또는 버튼 중복 클릭)이 1회성 `state`/`pkce`/`nonce` 쿠키를 덮어써 첫 콜백이 CSRF `state` 검증에 실패하던 문제. 이제 콜백이 transient/CSRF 실패 시 로그인을 1회 투명하게 자동 재시작(`nfm_auth_retry` 마커로 루프 방지)하며, 토큰 교환과 id_token 검증 실패는 재시도하지 않는다. 실패 단계는 로그로 남긴다(단계명만, 시크릿 값 없음).

## [0.10.0] - 2026-07-12

### Added
- **정렬 가능한 랭킹 리스트**: 값 순위 리스트(top talker, 타깃 포트, DNS 도메인/쿼리타입/실패/리졸버, 비용(클러스터/네임스페이스/모니터), 신뢰성 hotspot, scorecard worst, top movers, slowest, cross-AZ, hop 구성)에 opt-in 클릭 정렬 헤더 추가. 이름/값 기준 오름/내림차순, 원시값 기준. 개요/플로우/워크로드 컴팩트 티저는 고정 top-N 유지.

## [0.9.0] - 2026-07-12

### Added
- **정렬 가능한 데이터 테이블**: 컬럼 헤더 클릭으로 오름/내림차순 정렬(문자열, 숫자, 불리언 타입 인지). 플로우, 지연 tail, 신뢰성 breach, 네트워크 페어, 워크로드, 에이전트 커버리지, Athena 히스토리 결과(숫자/문자열 컬럼 자동 판별)에 적용. 표시 문자열이 아닌 **원시값 기준** 정렬, 클릭 전까지 기본 순서 유지, `aria-sort` 접근성 추가.

### Changed
- 에이전트 커버리지 테이블 기본 정렬을 결정론적 `instanceId` 오름차순으로 변경(기존 임의의 EC2 API 순서).

## [0.8.0] - 2026-07-12

### Added
- **토폴로지 노드 그룹핑**(namespace/AZ/cluster) + collapse/expand + 집계 엣지. 밀집 pod 맵을 소수의 그룹 노드로 접고 조사 대상만 전개; AZ 모드는 cross-zone 트래픽을 드러냄.
- **클릭으로 ego-network 격리**(1/2-hop) + 노드로 이동하는 **캔버스 검색**.
- **min-traffic 임계 슬라이더**(숨김 엣지 수 표시) + **인터랙티브 헬스 legend**(상태 클릭 시 해당 클래스만 격리).
- **노드 kind 아이콘**(pod/node/vpc/external) + **cross-AZ**, **high-retransmit 배지**. 색은 health 전용 유지, 부가 신호는 모양/아이콘/배지로.
- **결정론적 토폴로지 레이아웃** + 위치 지속(리로드와 필터 변경에도 안정) + **라이브 미니맵**.

## [0.7.0] - 2026-07-12

### Added
- **7일 분석 범위**: 기간 선택기에 `7d` 옵션 추가(분석 조회 창을 24시간에서 7일로 확대, 최대 `MAX_BUCKETS` 2016개 5분 버킷). 넓은 창이 DynamoDB를 폭주시키지 않도록 버킷별 플로우 쿼리 팬아웃에 동시성 풀(상한) 적용.
- **플로우 아카이브(S3 + Parquet)**: 모든 플로우 쓰기를 스트리밍(DynamoDB Streams에서 변환 Lambda를 거쳐 Kinesis Firehose로 전달, Parquet 변환)해 7일 DynamoDB TTL 삭제 전에 날짜 파티션 S3 아카이브로 저장, AWS Glue(`nfm_dashboard.flows_archive`, `dt` 파티션 프로젝션)에 카탈로그화하고 Athena 워크그룹으로 조회 가능.
- **히스토리 페이지**(`/history`): 아카이브를 임의 기간(라이브 7일 핫 경로를 넘어서)으로 조회하는 Athena 기반 페이지. 온디맨드 쿼리, 모니터/네임스페이스/메트릭 필터, 결과 테이블.

### Changed
- 앱 태스크 역할에 최소 권한 Athena/Glue/S3 권한 부여(`/api/history`용); flows 테이블에 DynamoDB Streams 추가.

## [0.6.0] - 2026-07-11

### Added
- **개요 요약 카드**: 랜딩 페이지에 한눈 요약 카드 6종 추가: 신뢰성 점수(SLO 0~100), 월 예상 비용 run-rate, 청구 트래픽 비율, DNS 상태(실패율 + 리졸버 p95), 트래픽 집중도(최상위 페어 점유율), 모니터 상태(정상/전체). 각 카드는 상세 페이지로 딥링크.

### Changed
- **좌측 사이드바 내비게이션**: 상단 가로 내비를 6개 그룹(개요/네트워크/분석/운영/비즈니스/도구)으로 전체 메뉴를 노출하는 좌측 사이드바로 교체; 컨트롤(새로고침, 언어, 테마)은 얇은 상단바로 이동.
- **전체 폭 콘텐츠**: 1536px 폭 제한 제거. 메인 영역이 사이드바 옆 전체 폭 사용.

## [0.5.0] - 2026-07-11

### Added
- 네트워크 분석 헤더에 **fleet 재전송 총량 + rate/GB**(전체 페어 합계) 추가.
- **지연 tail 지표**: p50/p90/p95/min/max에 p99 추가 + Latency 탭에 per-path p95와 지터(p95−p50) 랭킹 추가.
- **모니터 신뢰성 칩**: 모니터 목록 카드에 재전송/타임아웃 rate(events/GB) 건강도 칩 추가.
- **개요 골든시그널 스트립**: 버킷별 fleet 재전송률/타임아웃률 추세 추가.
- Reliability 탭에 **RTT와 재전송의 상관계수(Pearson r)** 배지 추가. 당초 계획한 Workload Insights 카테고리별 RTT는 NFM WorkloadInsights API가 `ROUND_TRIP_TIME`을 제공하지 않아 제외하고 이 상관계수로 대체.
- Dependencies 탭에 **트래픽 집중도** 스칼라(정규화 Shannon 엔트로피, Gini, 최상위 페어 점유율) 추가.
- **무음 전환 탐지**: 직전 창에는 있었으나 현재 창에서 0이 된 엔티티를 Movers 탭에 목록화.
- Topology 페이지에 **엣지 헬스 인접 매트릭스**(재전송/타임아웃 rate 기준 green/amber/red) + metric/health 토글 + 범례 추가.

### Changed
- 공유 `ratePerGb` 헬퍼 추출 및 재전송/타임아웃 rate 건강도 임계값(warn 5 / danger 10 events per GB) 통합. 모니터 칩, 토폴로지 헬스 매트릭스, 네트워크 표에서 일관 적용.

## [0.4.0] - 2026-07-11

### Changed
- **상단 가로 내비게이션 레이아웃**: 좌측 사이드바를 상단 가로 내비게이션 바(브랜드 + 버전 + "더보기" 오버플로우 드롭다운 메뉴 + 언어/테마/새로고침 컨트롤)로 교체하고, 메인 콘텐츠를 중앙 정렬된 `max-w-[1536px]`로 제한하여 넓은 모니터에서 콘텐츠가 좌우로 과하게 늘어나지 않도록 개선.

### Removed
- 좌측 `Sidebar` 및 `Topbar` 컴포넌트 제거. 브랜딩, 버전 표기, 내비게이션, 컨트롤은 새 상단 내비 헤더로 이전.

## [0.3.0] - 2026-07-11

### Added
- **네트워크 분석** 메뉴(`/network`): Datadog CNM 스타일 source scope별, dest scope별 집계(service/namespace/subnet/AZ/VPC/category/monitor), 지표 토글(볼륨/처리량/재전송/RTT), 행별 스파크라인, 재전송률 건강도 색상, 드릴다운 추가.
- 재사용 가능한 **FacetRail** 및 inline **Sparkline** 컴포넌트 추가.

### Changed
- Datadog식 dense 미학을 향한 **비주얼 폴리시**: 토큰, 카드/테이블 크롬, 테이블 밀도, empty/loading 상태 정리(라이트+다크).
- **토폴로지 그래프**: 엣지를 처리율 점선과 함께 연결 건강도(재전송률)로 색상화, 건강도 범례 + 지표 반영 엣지 폭 추가.
- 엔티티 검색이 인스턴스 ID, 모니터 이름, VPC ID까지 매칭하도록 확대.

### Fixed
- 이상 징후 spike 노이즈를 최소 절대 변화량 하한으로 감소(대형 spike와 임계값 이상은 계속 탐지).
- 좁은 카드에서 CategoryDonut 범례 오버플로우 수정(다크 모드).

## [0.2.0] - 2026-07-11

### Added
- **알림 / 이벤트** 메뉴: CloudWatch 알람 상태 + 파생 이벤트 피드(NHI 저하, 신뢰성 breach, 수집 공백, 재전송/타임아웃 급증) 추가.
- **검색** 메뉴: 토폴로지 노드, 최근 플로우, DNS 이름 통합 검색 + 관련 페이지 딥링크 추가.
- **설정** 메뉴: 사용자 조정 임계값(재전송/타임아웃/비용/이상 σ), 기본 기간, 모니터 필터(localStorage 유지), 알람 구독 도우미 추가.
- **비용 탐색** 메뉴: 클러스터/네임스페이스/범주/모니터별 과금 비용, 월간 run-rate, 절감 후보, 추세 추가.
- **이상 징후** 메뉴: baseline 편차 탐지(임계값 + 창 대비 급증) + 개요 이상 배지 추가.
- **리포트 / 내보내기** 메뉴: 현재 네트워크 상태 Markdown/CSV/인쇄 내보내기 + 플로우 테이블 CSV 버튼 추가.

### Changed
- 앱 태스크 역할에 `cloudwatch:DescribeAlarms` 권한 부여(알림 메뉴용).

## [0.1.0] - 2026-07-11

### Added
- 인사이트 허브 **효율성 & 비용 최적화** 탭: 과금 vs 무료(inter-AZ/VPC/Region) 트래픽 비율, 월간 비용 run-rate 추정, 상위 cross-AZ talker, 과금 비용 추세 추가.
- 인사이트 허브 **신뢰성 스코어카드 / SLO** 탭: 모니터별 NHI 가용성 %, 재전송/타임아웃률, 0-100 복합 신뢰성 점수 + 상태, 전체 가용성 게이지, breach 타임라인, 상위 불안정 서비스 추가.
- 인사이트 허브 **Top Movers** 탭: 직전 창 대비 데이터 전송량/재전송/타임아웃이 가장 크게 변한 엔티티(창 대비 델타 + 방향) 추가.
- **DNS 탭 심화**: 내부 vs 외부 쿼리 비율, 상위 NXDOMAIN 소스, 리졸버 지연 대역, rcode별 실패 분해, 상위 질의 소스 추가.

## [0.0.1] - 2026-07-10

### Fixed
- `/flows`의 React hydration mismatch(#418) 수정: 버킷 목록을 `useState` 초기화에서 `Date.now()` + `toLocaleTimeString`으로 생성해 서버 렌더와 클라이언트 하이드레이션이 달랐음. 이제 빈 상태로 시작해 마운트 시 클라이언트에서 채움.

## [0.0.0] - 2026-07-10

첫 정식 릴리스: Amazon Bedrock AgentCore 챗봇을 포함한 AWS Network Flow Monitor(NFM) Pod-to-Pod 관측 대시보드, 그리고 Phase 6 분석 고도화.

### Added
- **핵심 대시보드 (Phase 1~5)**
  - NFM KPI 타일(데이터 전송량, 재전송, 타임아웃, RTT, 네트워크 상태 지표), 델타, 스파크라인, 상위 talker, CloudWatch 딥링크를 갖춘 개요 페이지 추가.
  - DynamoDB 수집 파이프라인(NFM 상위 기여자 쿼리, 에이전트/모니터 상태, 홉 경로 데이터) 기반의 Flows, Paths, Monitors, Agents, Diagnose 페이지 추가.
  - SSE 스트리밍, MCP 도구, AI 진단을 갖춘 AgentCore 챗봇(플로팅 챗 + `/chat-popup` 독립 창) 추가.
  - Cognito 로그인, 키 패리티를 갖춘 ko/en i18n, 라이트/다크 테마의 SnowUI 디자인 토큰, 모바일 레이아웃(하단 탭, safe-area 처리) 추가.
- **분석 고도화 (Phase 6)**
  - WhaTap 스타일 force-directed 토폴로지 그래프(d3-force): 티어 플로우 맵, 리소스 아이콘, 태그 필터, 라이브 범례 추가.
  - 분석 집계 기반 5탭 Insights 허브(비용, 신뢰성, 지연, 의존성, DNS): 렌즈 필터 + Sankey/Toplist/StatDelta 위젯 추가.
  - per-monitor 상세 페이지: 지표 탐색기, NHI 줄무늬 밴드, 홉 경로 스텝퍼, 차트별 CloudWatch 보기/경보 링크 추가.
  - Workload Insights 페이지(`/workload`): 흐름 범주별 지표 상위 기여자 추가.
  - 흐름 범주를 3종에서 NFM `destinationCategory` 11종 전부로 확장(INTERNET, AWS_SERVICE, TRANSIT_GATEWAY, LOCAL_ZONE 추가).
  - 챗봇 재설계: 우측 드로어, 구문 강조, 후속 질문 칩, 정지 버튼, 코드 복사.
  - 페이지 풍성화: 개요 델타 + 스파크라인, 플로우 집계 스트립, 경로 기본 콘텐츠, 에이전트 커버리지 게이지 + 수집 사이클 스파크라인.
  - `app/src/lib/version.ts`로 이 변경 로그와 동기화되는 사이드바 앱 버전 라벨 추가.
  - DNS 인사이트 탭 로딩 스켈레톤 추가(첫 로드 시 "로깅 비활성화" 깜빡임 제거).

### Changed
- `app/package.json` 버전을 1.0.0으로 상향.

### Removed
- 앱 셸에서 SnowUI 푸터 저작자 표시 링크 제거(CC BY 4.0 디자인 저작자 표시는 README.md에 유지).

[Unreleased]: https://github.com/whchoi98/nfm-dashboard/compare/v0.25.0...HEAD
[0.25.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/whchoi98/nfm-dashboard/releases/tag/v0.22.0
[0.21.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.16.1...v0.17.0
[0.16.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.2...v0.13.0
[0.12.2]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/whchoi98/nfm-dashboard/compare/v0.0.1...v0.1.0
[0.0.1]: https://github.com/whchoi98/nfm-dashboard/compare/v0.0.0...v0.0.1
[0.0.0]: https://github.com/whchoi98/nfm-dashboard/releases/tag/v0.0.0
