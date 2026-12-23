# Casually Hacking My Rental E-Bike

## TL;DR

Voi's backend asks the phone *"where are you?"* and simply believes any answer. That's the whole bug.

The app enforces a distance rule ("get closer to unlock"), but the server never checks it, it just reads the coordinates the client sends. Say you're standing on the bike's own position and the server agrees with you.

My (very improvised) chain: from my home in Turin (IT) I **reserved** an e-bike parked in Copenhagen, made its **lights flash**, and then **unlocked it**. A real ride on a real street, ~1,200 km away. It lasted a few seconds, covered by promo credits, and the bike was relocked right after.

Everything was reported to Voi via Intigriti, triaged and reproduced: **Medium** severity, and then... let's say **risk accepted**. More on that later.

---
## It started as a holiday

Let me start with the important part: Denmark is beautiful.

In July 2026 my girlfriend and I spent a week in Copenhagen: Tivoli, the National Museum, a day trip to Odense, and the castles of northern Denmark. And if you've never been, Copenhagen is a city basically designed to be visited by bike. E-bikes are everywhere, so we did what everybody does there: grabbed one, and then kept using them pretty much every day.

That turned out to be a lucky choice. Some time later I discovered, by accident, that Voi (the company behind those bikes) also runs a public bug bounty on Intigriti. And I thought: I've been using their app for a whole week... maybe this time I have a bit of an advantage.

I did. My account still had all the rides we took around Copenhagen, coordinates included. From there I worked out which parameters the API uses to decide where you are, and then how to abuse them to be somewhere I wasn't.

---
## The key was already in my pocket

Rental apps hand you your own history for free: receipts, timestamps, ride IDs... and, in Voi's case, a **four-character short ID** for every vehicle you've ever ridden.

That's a nice amount of data, handed to me by design. It also turned out to be the only object reference the whole attack needs.

And it isn't a secret anyway: the short ID is printed on the vehicle itself and shows up on every receipt. You don't even need to guess it, you can just read it while walking down the street.

---
## Getting inside the app

Here's my Voi Android APK analysis 101:

1. Pull the split APK bundle (same bits as the store build).
2. Patch it with `apk-mitm`, so the app trusts user-installed CAs.
3. `adb install-multiple` it back onto the phone.
4. Point the phone's proxy at Burp/Caido and watch.

A short setup and every request the app made is now visible. 

### Static first

Honestly, the app is its own documentation. Once decompiled, the whole HTTP layer is a single Retrofit interface: **147 endpoints**. Auth, KYC, rides, payments, referrals, a safety quiz, a parking assistant... The serialized models showed me the payload shapes for ride start, precheck and end session before I had ever sent one.

![The decompiled app: 147 endpoints, the calls used in this post and the fields that start a ride](/assets/voi/static-apk.png)

### Four tokens

| Token | Lifetime | Job |
|---|---|---|
| `authenticationToken` | ~1.5 years | refresh token |
| `X-Access-Token` | 15 minutes | authorizes every rider call |
| `X-Precheck-Token` | 30 minutes | device + zone claim for the ride flow |
| `pricePromise` | minutes | server-signed price, bound to one vehicle |

Once those four made sense, the "mobile API" was only waiting to be abused.

---
## Proximity: trust me bro

Every zone ships with its distance rules: `reserveMeters: 5000`, `unlockMeters: 500`. In theory you can't reserve a bike from more than 5 km away, or unlock one from more than 500 m.

Back home in Turin, I asked the server about a bike I had ridden in Copenhagen:

```http
POST /v2/rides/group/precheck/4e4x
{"location": {"latitude": 45.07, "longitude": 7.68}}   ← Turin (rounded)
```

```json
"vehicle": {
  "category": "ebike",
  "location": {"latitude": 55.672, "longitude": 12.553},   ← Copenhagen
  "lockStatus": "locked",
  "batteryRange": {"level": "great", "range": 80}
}
```

Live position, battery and lock state of a vehicle a few countries away, plus a server-signed price for it. No distance check at all.

>***Note***
>*A month later the same call showed the bike 4.63 km further along, with a fresh timestamp. That's live telemetry, not a cache.*

---
## Reserving a bike in another country

Next step, the reservation, with one single change: as *my* location I declare **the bike's own coordinates**.

```http
POST /v2/gateway/reservation/start
{"vehicleShortId": "4e4x", "userLocation": {<the bike's coordinates>}, "pricePromise": "…"}
→ 200 {"expires_at": …, "id": "…"}
```

And this is my favourite part, because the app itself shows it:

![30 Aug, 15:23 — e-bike 4E4X "Prenotato" in Copenhagen, on my phone in Turin](/assets/voi/reserved-from-turin.jpg)

That's my phone's own screenshot. Bike **4E4X**, **"Prenotato"** (reserved), **10:51** left on the clock, with the **Trova** (find) and **Segnala** (report) buttons. And then the cherry on top, the app's own banner: **"Avvicinati al veicolo per sbloccarlo"**, *get closer to the vehicle to unlock it.*

The app knows I'm not there. The server doesn't care.

---
### Making it blink

Holding a reservation unlocks the "find my bike" features. One of them is an endpoint I had completely missed in the decompiled code, and only noticed in live traffic:

```http
POST /edge/vehicles/{vehicle_id}/flash-lights   → 204 No Content
```

A controlled A/B pair, seconds apart:

| Caller | Relationship to the bike | Result |
|---|---|---|
| Account C | holds the reservation, made from Turin | **204: lights flashed** in Copenhagen |
| Account B | no reservation | **401** |

So the authorization is correct *per reservation*. The problem is that the reservation itself is handed out based on a GPS position the client just made up.

Somewhere in Copenhagen, on a Sunday afternoon, a bike was blinking at nobody. That's good prank material.

---
## The full chain

Only one question was left: can you actually unlock one? Well yes, with five calls:

1. `auth/session`: fresh 15-minute token
2. `edge/precheck-token` for zone 12 (Copenhagen)
3. `rides/group/precheck/4e4x`, sent **from Turin**: live position + signed price
4. `payments/preauthorize` → `204`, no 3DS challenge
5. `rides/start`, declaring the bike's coordinates as mine:

```http
POST /v3/rides/start/<vehicle-uuid>
{"location": {<the bike's coordinates>}, "pricePromise": "…", "deviceToken": "…",
 "startFromNRZ": false, "startFromSSZ": false}
```

>***Note***
>*Look at the last line of that request: `startFromNRZ` and `startFromSSZ` mean "I'm starting from a no-ride zone" and "from a slow-speed zone", and it's the client that fills them in. I only ever sent `false`, so I can't say if the server double-checks them.*

```http
HTTP/1.1 201 Created
Date: Mon, 31 Aug 2026 20:34:39 GMT

{"id": "095a37c6-…", "vehicleShort": "4e4x", "zoneId": "12", "startTime": "2026-08-31T20:34:39Z", …}
```

**201.** A real e-bike on a Copenhagen street, physically unlocked.

These two screenshots show the whole hack. It's a different bike (**494D**) because of course I forgot the first rule and didn't take a screenshot of the unlock the first time I did this, but the trick is the same: my blue dot never leaves Italy, while the bike goes from reserved to unlocked.

![E-bike 494D "Prenotato" (reserved), my dot in Italy, and the app still saying "get closer to unlock"](/assets/voi/reserved-494d.jpg)
![E-bike 494D "Sbloccato" (unlocked), ride timer at 01:00, my dot still in Italy](/assets/voi/ride-494d.jpg)

On the second one the app even shows a **"Zona a traffico vietato"** (no-ride zone) badge while the ride is running. The app is confused about where I am, the server just doesn't care (like Voi with my bounty).

>***Fun fact***
>_My biggest fear wasn't the unlock, it was not being able to STOP the ride. Imagine the bike in Copenhagen, with the meter running, and me in Turin with no way to walk over and lock it. So I would say using a prepaid card is the best choice._

Fortunately in just a few seconds I was able to stop it: `end_session`, bike relocked. And the app filed the ride like any other:

![The receipts list: one 1-minute ride, 31 Aug 22:34, 0 kr](/assets/voi/receipts-list.png)
![The receipt: 4e4x, 31 Aug 22:34, 2.50 kr, paid with credits](/assets/voi/poc-receipt.png)

Bike **4e4x**, start and end **22:34**, 2.50 kr per minute, covered by credits, total 0 kr. (The credits come from a 50 DKK promo I had looked up online for the Copenhagen trip. So let's say Voi sponsored this research.)

### The detail that makes it embarrassingly fixable

- `end_session` returned an `endLoc` taken **from the vehicle's own telemetry**.
- `rides/history` stored as `startLoc` **the coordinates I made up**.

The backend knows where the bike is the whole time. It just never compares that with where the rider says they are. One server-side check closes the whole chain.

### Where the bike really was

Fair question: how do I know there was a real bike on the other side, and not just a server being polite? Because the bike has its own GPS, and it kept telling me where it was (rounded here, ~100 m):

| When | Who says it | Bike position | Meanwhile, in Copenhagen |
|---|---|---|---|
| 30 Aug | precheck | `55.673, 12.554` | parked, minding its own business |
| 31 Aug, 22:18 | precheck | `55.673, 12.554` | still there |
| 31 Aug, 22:34 | the bike itself, at the end of my ride | `55.673, 12.554` | unlocked for 17 seconds, went nowhere |
| 30 Sep | precheck | `55.647, 12.612` | 4.63 km away: somebody (or Voi's van) took it for an actual ride |

And me? On my sofa in Turin the whole time, a few countries away.

---
## WHAT IF I wasn't nice?

One bike blinking at nobody is funny. The interesting part is asking what the same bug looks like in the hands of someone with worse intentions. So, what I know and what I'm only guessing:

| Idea | Would it work? |
|---|---|
| Stop a random bike **while someone is riding it** | **No.** Tested against my own live ride from a second account: refused. The server ends *your* ride, not the one you point at. |
| Flash a bike you have nothing to do with | **No.** Without a reservation it's a `401`. |
| Make the **whole fleet blink** at the same time | **Not tested.** Every flash needs its own reservation (which works from abroad, I did it on one bike), so it all depends on how many one account can hold and how fast someone notices. |
| Monitor **every vehicle in a city**, all day long | **Yep, at least for all of Copenhagen.** Some live telemetry is never too bad these days. |

I'd have loved to see a whole Copenhagen square blinking like a Christmas tree, I won't lie. But that will be for another... never mind, let's keep that row as "not tested".

### Let's have some fun: The whole city on a map

Someone playing around with the API could possibly visualize and monitor the entire fleet of a city, vehicle by vehicle.

The app shows you the bikes around you, that's its job. But the server doesn't send just those: with a normal rider account, it hands over the **entire city** in one go. So, with the power of AI in my hands, why not build a whole fleet map, pixels included of course?
Every square is a bike (or a group of them) and tells you what the server says about it:

![My fleet map with one e-bike selected: battery at 20%, position and movement on the right. Copenhagen, 14 October, 09:01](/assets/voi/fleet-map.jpg)

[**Explore the fleet map →**](https://gianlucabassani.com/voi-fleet-map/) recorded replay of the four snapshots with Copenhagen's zone rules. The live mode needs your own Voi token and a local helper — Voi sends no CORS to this domain and the site CSP blocks external calls, so it doesn't run live from here. [Source on GitHub](https://github.com/gianlucabassani/voi-fleet-map).

That's roughly **3,500 e-bikes** (the server rounds the size of the groups) on 1,900 spots in a single answer, each spot with its battery level. Ask again after a minute and you can see what changed: a few bikes appear, a few disappear, a couple shift by some metres. Copenhagen is the only city I have data for (the other zone I tried came back empty), but I'd be surprised if it were the only city working like this.

What I can't say is that this follows *people*. There are no names, no accounts and no rider IDs in there, and I only took four snapshots in five minutes, where practically every bike was parked. But leave something like this running for weeks and you'd know how many bikes Voi has, where they pile up, which ones are running flat and when they get moved. If I were a competitor, I'd call that a very generous API.

---
## Disclosure (The art of silence)

- **31 Aug**: submitted to Voi via Intigriti, the same night as the unlock. The program page promises a first response in "< 2 weeks". Cute.
- **30 Sep**: a month of silence. Read-only re-check: still reproducible. I ping the thread. No pong.
- **12 Oct**: six weeks in, I write to Intigriti support to check if anybody is alive in there.
- **14 Oct**: somebody is! Triaged, reproduced, forwarded to Voi. My High (7.6) becomes a **Medium (6.5)**, because the high ones are probably about making them explode (jk).
- **Now (22 Dec)**: SILENCE. After 113 days nobody even replied to say it was a duplicate or smth. So let's say Voi **accepts the risk**, and set the program to **Suspended**. Awesome.

---
## Conclusions (maybe?)

- Client-side checks are UX, not security. If a rule matters, it lives on the server.
- Your own account data is the best starting surface you have: receipts, histories, exports.
- The app is only the pretty part. The interesting stuff is in the requests it sends, so go and read them.

I went to Denmark for Vikings and castles, and came back with a fun story about pwning e-bikes from another country. What a curse, being into cybersec.

Next holiday I'll try to leave the bikes alone... no promises though.

See ya!

\~ 0xPr1m3
