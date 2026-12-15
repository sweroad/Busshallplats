# Busshållplats

Webbapp (PWA) för iPhone som visar avgångar från en hållplats, som skylten vid hållplatsen:
linje, destination, när nästa buss går och när den efter går.

- Sök hållplats, välj läge (riktning) eller alla lägen. Med platsåtkomst sorteras träffarna
  närmast först och visar avståndet, så att hållplatser med samma namn går att skilja åt.
- Stjärnan sparar hållplats + läge som favorit. Startskärmen visar tre favoriter, närmast
  först när platsen är känd (annars senast använd först), och de senast visade; alla
  favoriter finns under ”Alla favoriter”. Favoriterna på startskärmen visar de tre närmaste
  avgångarna direkt på kortet, med nedräkning.
- ”Visa på startsidan” på avgångstavlan väljer vilka linjer favoritkortet visar, t.ex. bara 1
  och 4 på Östra Centrum. På tavlan står de linjerna överst och övriga avgångar under.
- Linjefärger som på skyltarna för JLT:s stadslinjer i Jönköping, Västtrafiks spårvagnar och
  stombussar i Göteborg och UL:s stadsbussar i Uppsala. Färgerna är avlästa ur bolagens
  linjekartor och står i `js/departures.js`; övriga linjer visas utan färgplatta.
- Avgångarna uppdateras automatiskt så fort Trafiklab har nyare tider (en sekund efter att
  deras svar gått ut, ungefär en gång i minuten), men bara medan appen syns på skärmen. I
  bakgrunden (annan app, låst skärm) görs inga anrop, och när appen syns igen hämtas direkt om
  tiderna hunnit bli gamla. Minuterna räknas ner av sig själva; från 20 minuter kvar visas
  klockslag. Nedräkningen stannar på 1 min; NU visas bara när Trafiklabs senaste svar säger
  att bussen avgår inom en halv minut. En sen buss står kvar tills Trafiklab tar bort den,
  vilket sker när bussen har gått.
- Saknas ”Nästa” inom en timme hämtas timmen efter (API:et ger 60 minuter per anrop). Den
  återanvänds i fem minuter, så att den automatiska uppdateringen inte dubblar anropen.

Data: [Trafiklab Realtime APIs](https://www.trafiklab.se/api/our-apis/trafiklab-realtime-apis/)
(hållplatssök och avgångar). API:et tillåter anrop direkt från webbläsaren, så appen behöver
ingen egen server.

## API-nyckel

Skapa ett projekt på trafiklab.se och lägg till *Trafiklab Realtime APIs*. Nyckeln anges i appen
under Inställningar (sparas i webbläsaren), eller byggs in: kopiera `config.example.js` till
`config.js` och fyll i. `config.js` checkas inte in, men nyckeln går att läsa för den som
öppnar sidan.

## Köra lokalt

```bash
python3 -m http.server 5180
```

Öppna http://localhost:5180.

## På iPhone

Appen publiceras med GitHub Pages från grenen `main`:
https://sweroad.github.io/Busshallplats/

Öppna adressen i Safari, välj Dela → Lägg till på hemskärmen och ange API-nyckeln under
Inställningar.

Nya versioner: en push till `main` publiceras inom någon minut. Appen hämtar filerna från nätet
först, och en app på hemskärmen laddar om sig när den öppnas efter mer än tio minuter i
bakgrunden, så den nya versionen kommer av sig själv. Höj `VERSION` i `sw.js` vid varje
release, så att även den sparade offlinekopian byts ut. Inställningar och favoriter ligger i
`localStorage` och påverkas inte; se kommentaren i `js/store.js` om hur sparat data ändras.

Obs: på iPhone har en app på hemskärmen eget lagringsutrymme, skilt från Safari. Nyckel och
favoriter måste därför anges i appen på hemskärmen.

## Filer

- `index.html`, `styles.css`: sidan.
- `js/app.js`: vyer och navigering (`#/`, `#/s/{id}`, `#/s/{id}/{läge}`, `#/favoriter`).
- `js/api.js`: anrop till Trafiklab.
- `js/departures.js`: gör om avgångarna till rader med Avgår och Nästa.
- `js/store.js`: nyckel, favoriter och senast visade i `localStorage`.
- `sw.js`, `manifest.webmanifest`, `icons/`: PWA. Ikonerna ritas med `node tools/make-icons.mjs`.
