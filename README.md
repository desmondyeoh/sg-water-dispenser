# SG Water Dispenser App

A mobile-first progressive web app (PWA) to find the nearest public water dispenser or drinking-water point in Singapore, with a map view and precise location.

## What it does

- Asks the browser for precise location (`enableHighAccuracy: true`), only after the user taps the button, and shows the reported accuracy.
- Searches real, community-mapped OpenStreetMap points within 1, 2 or 5 km: `amenity=drinking_water` and `drinking_water=yes`.
- Shows pins on a Leaflet / OpenStreetMap map and a nearest-first list with straight-line distance, useful tags, a Google Maps walking-directions link and the OpenStreetMap record.
- Works without location permission: pick a Singapore area or search the map centre.
- Installable PWA with an offline app shell. The last set of public pins is cached locally so a failed live search can show clearly labelled earlier results.

## Data and limitations

Data comes live from the [OpenStreetMap Overpass API](https://overpass-api.de/). No dispenser locations are hardcoded or invented.

Coverage is **incomplete and unverified**. Many real dispensers in malls, schools, parks, community clubs and transport hubs are not mapped. A mapped point may have been removed, may be closed, or may be access-restricted. Distances are straight-line, not walking distance. If Overpass fails, the app says so and shows no fake pins.

## Privacy

Location is requested only on a button tap. Coordinates are sent to the Overpass API because that query needs a search centre, and map tiles are loaded from OpenStreetMap. The app has no backend, no accounts and no analytics. It does not store the user's coordinates; the offline cache contains public pins and distances only. The service worker never caches location queries.

## Run it

Geolocation and service workers need HTTPS or `localhost`.

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Any static HTTPS host works. There is no build step.

## Test

```sh
node test.js
node --check app.js
node --check sw.js
```

## Next steps

- Add verified Singapore datasets if a public, licensed source becomes available.
- Let users report a missing or broken dispenser back to OpenStreetMap.
- Add filters for access, opening hours and bottle-refill points where tags exist.
