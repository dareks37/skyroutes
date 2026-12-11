# Integracja modułu `src/vfx.js`

Moduł dokłada do gry efekty podnoszące „filmowość” lotu: smugi z końcówek
skrzydeł, smugi kondensacyjne, dym spod opon, kurz przy kołowaniu, reflektory
lądowania, stroboskopy, żar silników i drgania przy przeciągnięciu.

Moduł **nie modyfikuje** żadnego istniejącego pliku — całość integracji to
kilka linijek w `src/main.js` opisanych niżej.

---

## 1. Import

W `src/main.js`, w bloku importów (po `import { createWorld } from './world.js';`):

```js
import { createVfx } from './vfx.js';
```

## 2. Utworzenie modułu — zaraz po stworzeniu świata

W sekcji `/* 1. BOOTSTRAP */`, bezpośrednio po linii `const world = createWorld(scene);`:

```js
const vfx = createVfx(scene);

// Jakość dobierana automatycznie: na urządzeniach dotykowych (telefon/tablet)
// wyłączamy najdroższe efekty. `isTouchDevice` jest już zdefiniowane wyżej.
vfx.setQuality(isTouchDevice ? 'low' : 'high');
```

Jeżeli w przyszłości pojawi się ustawienie jakości w menu, wystarczy wywołać
`vfx.setQuality('low' | 'medium' | 'high')` — można to robić w locie.

## 3. Podpięcie modelu samolotu

W funkcji `startFlight()`, w bloku `/* --- model 3D --- */`, **po**
`scene.add(model.group);`:

```js
  model = buildAircraftModel(spec);
  scene.add(model.group);
  vfx.setAircraft(model.group, spec);   // <-- DODAĆ
```

Na końcu `startFlight()` (w bloku `/* --- stan lotu --- */`) warto jeszcze
wyczyścić ślady po poprzednim locie:

```js
  vfx.reset();
```

### Odpięcie przy zmianie ekranu

W funkcji `clearAircraft()`, **przed** `disposeObject(model.group)`:

```js
function clearAircraft() {
  if (!model) return;
  vfx.setAircraft(null, null);          // <-- DODAĆ (zanim zwolnimy model)
  scene.remove(model.group);
  disposeObject(model.group);
  model = null;
}
```

To ważne: `setAircraft(null)` odpina podgrupę drgań i zwalnia referencję do
modelu. Bez tego moduł trzymałby wskaźnik na zwolnioną geometrię.

## 4. Miejsce wywołania `update()` w pętli — NAJWAŻNIEJSZE

`vfx.update()` **musi** zostać wywołany:

* **po** synchronizacji pozycji modelu (`model.group.position.copy(flight.position)`),
  bo moduł czyta macierz świata samolotu, żeby policzyć pozycje końcówek
  skrzydeł i dysz,
* **przed** `renderer.render(...)`.

Zalecane miejsce: zaraz po aktualizacji kamery — wtedy wstęgi są obracane do
aktualnej, a nie poprzedniej pozycji kamery. W funkcji `frame()`:

```js
  /* --- kamera --- */
  if (gameState === 'menu' || !flight) updateMenuCamera(dtReal);
  else rig.update(dtReal, flight);

  /* --- efekty wizualne --- */
  vfx.update(dtReal, flight, camera);          // <-- DODAĆ TUTAJ

  /* --- świat: w pauzie stoi, poza lotem płynie zwykłym tempem --- */
  const dtWorld = ...
```

Uwagi:

* przekazujemy `dtReal`, nie `dtSim` — efekty mają płynąć w tempie obrazu
  (moduł sam ucina klatki dłuższe niż 50 ms),
* `flight` może być `null` (menu, ekran wyniku) — moduł wtedy tylko wygasza to,
  co zostało w powietrzu,
* w pauzie wystarczy podać `0` jako `dt`, jeśli efekty mają zamarznąć:
  `vfx.update(gameState === 'paused' ? 0 : dtReal, flight, camera);`.

### Dlaczego drgania przeciągnięcia działają mimo nadpisywania pozycji

`main.js` co klatkę ustawia `model.group.position` i `.quaternion` z fizyki,
więc dokładanie do nich offsetu nie miałoby sensu (a dodatkowo trzęsłoby
kamerą, bo `cameraRig` śledzi właśnie tę grupę).

Dlatego `setAircraft()` tworzy wewnątrz grupy samolotu podgrupę **`vfxBuffet`**
i przenosi do niej wszystkie dzieci modelu. Drgania są nakładane na tę
podgrupę, czyli na sam model — transformacja `model.group` pozostaje
nietknięta. Konsekwencje:

* `model.group.children` to po podpięciu jeden element (`vfxBuffet`),
* `model.gearGroup`, `model.beacon`, `model.engineGroups` **działają dalej** —
  to wciąż te same obiekty, zmienił się tylko ich rodzic,
* `disposeObject(model.group)` nadal obchodzi całe poddrzewo,
* `vfx.setAircraft(null)` / `vfx.dispose()` przywracają dzieci na swoje miejsce.

## 5. Dym spod opon — podpięcie do przyziemienia

W funkcji `handleTouchdown()`, obok istniejącego wstrząsu kamery
(`rig.shake(...)`):

```js
  const vs = Math.abs(td.verticalSpeed);
  const perf = spec.perf;

  // wstrząs kamery proporcjonalny do twardości przyziemienia
  rig.shake(clamp(vs / Math.max(1, perf.maxLandingVs), 0.15, 3) * 1.4);

  // dym i smugi spod opon                                    <-- DODAĆ
  vfx.touchdown(clamp(vs / Math.max(1, perf.maxLandingVs), 0, 1), td.position);
```

`hardness` z zakresu 0..1 steruje liczbą, rozmiarem i czasem życia kłębów
(przy 1,0 dym utrzymuje się około 2,5 s).

## 6. Noc — reflektory lądowania i halo świateł

```js
vfx.setNight(true);   // zapala reflektory i dodaje halo wokół błysków
vfx.setNight(false);  // dzień — stroboskopy i beacon nadal widoczne
```

Porę dnia trzyma moduł `weather.js`, który wystawia getter `nightFactor`
(0 = dzień, 1 = pełna noc). Najprościej spiąć to w pętli, obok
`weather.update(...)`:

```js
  vfx.setNight(weather.nightFactor > 0.5);
```

Wywołanie jest tanie (zwykłe przypisanie flagi), więc można je robić co klatkę
— nie trzeba pilnować zmian presetu. Jeśli wolisz reagować tylko na zmianę
pogody, wystarczy wywołać `vfx.setNight(...)` tam, gdzie wołane jest
`weather.setPreset(...)`.

Próg 0,5 wypada między presetem zmierzchowym a nocnym; można go obniżyć do
~0,4, jeśli reflektory mają zapalać się już o zmierzchu.

Reflektory zapalają się tylko przy **wysuniętym podwoziu** (`flight.gearDown`),
więc po schowaniu podwozia gasną same — tak jak w prawdziwym samolocie.
Plama światła na pasie pojawia się poniżej ~420 m nad terenem.

## 7. Jakość

| | `low` | `medium` | `high` |
|---|---|---|---|
| wstęgi z końcówek skrzydeł | 18 próbek | 40 | 64 |
| smugi kondensacyjne | **wyłączone** | 72 próbki | 112 |
| kurz przy kołowaniu | **wyłączony** | tak | tak |
| halo wokół świateł w nocy | nie | tak | tak |
| pula cząstek | 48 | 90 | 120 |

Wszystkie bufory są alokowane raz, w maksymalnym rozmiarze — zmiana jakości
skraca tylko aktywną część (`drawRange`), nie przealokowuje pamięci.

## 8. Sprzątanie

`vfx.dispose()` zwalnia wszystkie geometrie, materiały i tekstury modułu,
usuwa jego grupy ze sceny i przywraca strukturę modelu samolotu. Gra nie ma
obecnie ścieżki zamykania sceny, więc wywołanie nie jest konieczne — przyda
się, gdyby pojawił się hot-reload albo przełączanie światów.

---

## Pełna lista efektów i warunków wyzwalania

| # | Efekt | Warunek |
|---|---|---|
| 1 | Smugi z końcówek skrzydeł | w powietrzu, `speed > 8`; siła = `clamp((stallSpeedEff*1.6 / max(speed,1)) * (1 + |bank|*1.2) - 0.7, 0, 1)`, czyli mała prędkość względem przeciągnięcia lub ciasny zakręt; przy ziemi (`AGL < 25 m`) przygasa |
| 2 | Smugi kondensacyjne | w powietrzu, `position.y > 7000 m` (pełna siła od 7900 m), siła rośnie z `spool`; jedna smuga na silnik (An-225 — 6, A380 — 4, B737 — 2); wyłączone przy jakości `low` |
| 3 | Dym spod opon | `vfx.touchdown(hardness, position)`; kłęby spod obu goleni głównych, gasną w ~2,5 s |
| 4 | Kurz przy kołowaniu | `flight.onGround && speed > 15 m/s`; wyłączony przy jakości `low` |
| 5 | Reflektory lądowania | `setNight(true) && flight.gearDown`; plama na pasie dodatkowo poniżej 420 m nad terenem |
| 6 | Stroboskopy i beacon | zawsze; podwójny błysk na końcówkach skrzydeł co 1,5 s, czerwona lampa pulsuje co 1,15 s; w nocy z halo |
| 7 | Żar silników | `flight.spool > 0,78`, jasność rośnie do pełnego ciągu |
| 8 | Drgania modelu (buffet) | `flight.stalled`, amplituda rośnie z głębokością przeciągnięcia (dla An-225 maks. ~0,7 m) |

## Co moduł czyta z `flight` (FlightModel)

`speed`, `spool`, `bank`, `onGround`, `gearDown`, `stalled`, `altitudeAGL`,
`stallSpeedEffective`, `position`. Wszystkie pola są opcjonalne w tym sensie,
że brak któregokolwiek nie wywraca modułu — po prostu dany efekt się nie
odpali.

## Co moduł czyta ze `spec` (aircraft.js)

`wing.span`, `wing.y`, `wing.rootChord`, `wing.tipChord`, `wing.sweep`,
`body.length`, `body.radius`, `engines.positions`, `engines.radius`,
`engines.length`, `engines.y`, `gear.height`, `perf.stallSpeed`.
Punkty emisji są liczone tym samym wzorem, którym `buildAircraftModel()`
rozmieszcza skrzydła, silniki i podwozie, więc trzymają się modelu co do metra.
