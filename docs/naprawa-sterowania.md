# Naprawa sterowania — „obrót się zapętla po puszczeniu A / D"

Dokument powstał przy naprawie zgłoszenia:

> „Gdy używam klawiszy A lub D, obrót jakby się zapętlał. Puszczasz klawisz,
> a samolot dalej się zaczyna obracać."

Zakres prac po stronie `src/input.js` jest **zamknięty** (opis w sekcji 2).
Sekcja 3 to zadanie dla agenta pracującego nad `src/physics.js` — tam leży
główna przyczyna zgłoszenia i bez tej poprawki błąd nie zniknie.

---

## 1. Wyniki weryfikacji hipotez (z liczbami)

Pomiary: atrapa DOM, `dt = 1/60 s`, samolot A380 (`perf.rollRate = 0.70`),
`authority = 1.0`, prędkość 220 m/s, wysokość 2000 m.

| # | Hipoteza | Werdykt | Dowód |
|---|----------|---------|-------|
| 1 | Oś roll nie wraca do zera po `keyup` | **POTWIERDZONA (częściowo)** | patrz 1.1 |
| 2 | Łączenie osi klawiatury i dotyku | **POTWIERDZONA** | patrz 1.2 |
| 3 | Złe `dt` / brak `update()` w pauzie | **OBALONA** | patrz 1.3 |
| 4 | Oś dochodzi do zera asymptotycznie i grzęźnie w (0, 0.05) | **OBALONA** | patrz 1.4 |
| 5 | Autorepeat / `event.repeat` | **OBALONA** | patrz 1.5 |
| — | **Odwrócony znak tłumienia przechyłu w `physics.js`** | **POTWIERDZONA — to jest przyczyna zgłoszenia** | patrz 1.6 |

### 1.1 Hipoteza 1 — zgubiony `keyup`

`keyId()` używa `e.code`, więc układ klawiatury i Shift nie mają znaczenia:

* sekwencja `keydown A → keydown Shift → keyup Shift → keyup A`
  (identyfikator to `KeyA` w obu zdarzeniach) — **działa poprawnie**,
  `roll` dochodzi do 0 po 13 klatkach (0,217 s). Hipoteza w części „Shift" obalona.

Ale realne dziury istniały:

| scenariusz | `controls.roll` po 3 s (przed naprawą) | po naprawie |
|---|---|---|
| `keydown A → keydown Meta (Cmd) → keyup Meta`, bez `keyup A` (macOS gubi keyup) | **−1 (na zawsze)** | 0 po 13 klatkach |
| `keydown D → visibilitychange: hidden`, bez `keyup`/`blur` | **+1 (na zawsze)** | 0 po 1 klatce |
| `keydown D → okno traci fokus, żadne zdarzenie nie dociera` | **+1 (na zawsze)** | 0 po 43 klatkach (0,72 s: 30 klatek strażnika + 13 klatek zjazdu osi) |
| `keydown D → window blur` | 0 po 14 klatkach (działało) | 0 po 1 klatce |

Wniosek: `blur` był obsłużony, ale `visibilitychange`, `Cmd` i cichy zanik
fokusu — nie. Na macOS `Cmd+R` / `Cmd+S` / `Cmd+Tab` przy trzymanym `A`/`D`
zostawiały oś na ±1 **na stałe** — samolot kręcił się bez końca.

### 1.2 Hipoteza 2 — oś dotykowa

`strongest()` jest poprawne, a `reset()` faktycznie zerował oba zestawy osi
(pośrednio, przez `releaseTouch()`). Problem był gdzie indziej: `pointerup`
nasłuchiwany był **wyłącznie na `#stick`**. Gdy `setPointerCapture()` nie
zadziała albo element zniknie w trakcie przeciągania (`#touch.hidden` to
`display: none !important`), `pointerup` trafia w `window` i nigdy nie dociera
do `stickUp()`:

| scenariusz | przed | po |
|---|---|---|
| `pointerdown` na drążku (wychylenie 0,78) → `pointerup` w `window` | `roll = 0.7777` **na zawsze** | 0 po 1 klatce |

### 1.3 Hipoteza 3 — `dt` i pauza — OBALONA

`src/main.js:746` woła `input.update(dtReal)` **bezwarunkowo, w każdej klatce**,
przed rozgałęzieniem na stany gry. `dtReal` jest już ograniczone przez
`MAX_FRAME_DT`, a `input.update()` dodatkowo tnie je przez `MAX_DT = 0.1`.
W pauzie `main.js:347` woła `input.setEnabled(false)`, co zeruje osie.
Oś nie zostaje zamrożona. Bez zastrzeżeń.

### 1.4 Hipoteza 4 — martwa strefa i zaokrąglenie — OBALONA (ale warto było sprawdzić)

To była najbardziej prawdopodobna hipoteza i **nie potwierdziła się**:
`approach()` używało `Math.max(0, …)` / `Math.min(0, …)`, więc oś osiągała
**dokładnie** 0, a nie asymptotycznie.

Ślad `controls.roll` po `keyup` (trzymanie D przez 1 s, `dt = 1/60`), przed naprawą:

```
0.9250 0.8500 0.7750 0.7000 0.6250 0.5500 0.4750 0.4000
0.3250 0.2500 0.1750 0.1000 0.0250 0.0000 0.0000 …
```

* `roll === 0` od klatki **14** (0,2333 s).
* W przedziale (0, 0.05) oś przebywała **dokładnie 1 klatkę** (wartość `0.025`).
  Jedna klatka to za mało, żeby cokolwiek „zapętlić".
* Przy zmiennym `dt` (0,0167 / 0,0083 / 0,0201 / 0,0042 / 0,0334 s) też dochodziła
  do dokładnego zera — po 15 klatkach.

Hipoteza obalona, **ale ryzyko było realne**, więc i tak je usunąłem (sekcja 2).
Po naprawie ślad to:

```
0.9250 … 0.1750 0.1000 0.0000 0.0000 …
```

`roll === 0` od klatki **13**, liczba klatek w przedziale (0, 0.05): **0**.

### 1.5 Hipoteza 5 — autorepeat — OBALONA

`onKeyDown` używa `e.repeat` tylko do blokowania wielokrotnych akcji
jednorazowych. Test: `keydown G` + 2× `keydown G {repeat:true}` →
`consumeActions().gear === true` dokładnie raz. Autorepeat niczego nie resetuje.

### 1.6 PRAWDZIWA PRZYCZYNA — `physics.js:195-197`

Człon „łagodnej stateczności" ma **odwrócony znak** i jest sprzężeniem
zwrotnym **dodatnim**: zamiast tłumić przechył, rozkręca go. Izolowany test
(sama matematyka kwaternionów, bez grawitacji i bez zakrętu), start z `bank = −20,05°`:

```
t =  1,0 s   bank =  −30,95°
t =  5,0 s   bank = −118,22°
t = 10,0 s   bank = −172,84°
t = 20,0 s   bank = −179,92°
```

Ten sam przebieg na pełnym `FlightModel` (A380, 220 m/s, 2000 m), po 0,5 s
trzymania `D` i puszczeniu klawisza — `ctrl.roll` jest już **dokładnie 0**,
więc warunek `Math.abs(ctrl.roll) < 0.05` jest spełniony i tłumienie DZIAŁA,
tylko w złą stronę:

```
bank startowy  −27,07°
t =  1,0 s   bank =  −41,32°   kurs 358,0°
t =  2,0 s   bank =  −61,14°   kurs 354,8°
t =  5,0 s   bank = −132,64°   kurs 316,0°
t = 10,0 s   bank = −174,75°   kurs 242,6°
t = 20,0 s   bank = −179,94°   kurs  96,8°
```

To jest **dokładnie** to, co zgłosił gracz: klawisz puszczony, a samolot dalej
się przechyla i w kółko zmienia kurs. Przyczyna leży **poza `input.js`**.

---

## 2. Co zostało zrobione w `src/input.js`

1. **Oś dochodzi do DOKŁADNIE zera.** `approach()` przyciąga wartość do 0
   poniżej `AXIS_SNAP = 0.02` (dodatkowo `Math.max/min` chroni przed przeskokiem
   przez zero).
2. **Martwa strefa wyjściowa `CONTROL_DEADZONE = 0.05`** na `pitch`/`roll`/`yaw`.
   Wartość dobrana **celowo równa progowi neutrum z `physics.js`** — gwarantuje,
   że `controls.roll` nigdy nie oddaje wartości z przedziału (0, 0.05).
   Zmierzone: 0 klatek w tym przedziale (było 1).
   **Kontrakt: jeśli próg w `physics.js` się zmieni, trzeba zmienić tę stałą.**
3. **Zgubiony `keyup` przy Cmd / klawiszu Win.** `keydown` dla `Meta*`/`OS*`
   czyści wszystkie niemodyfikujące klawisze; `keyup` dla `Meta*` robi to samo;
   `keydown` z `e.metaKey === true` nie jest w ogóle rejestrowany (to skrót
   systemowy, nie sterowanie).
4. **Utrata fokusu / ukrycie karty.** `blur`, `focus`, `pagehide` oraz
   `visibilitychange` (gdy `document.hidden`) wołają nowe `releaseAll()`:
   zwalnia klawisze, zwalnia dotyk i zeruje osie wygładzane **natychmiast**.
5. **Strażnik „martwego klawisza".** `update()` narasta własny zegar z `dt`.
   Jeśli coś jest zapisane jako wciśnięte, `document.hasFocus() === false`
   i od ostatniego zdarzenia klawiatury minęło ponad `STUCK_KEY_TIMEOUT = 1.5 s`
   — klawisze są zwalniane. Dodatkowo `document.hidden` zwalnia od razu.
6. **Siatka bezpieczeństwa dla dotyku.** `pointerup`/`pointercancel` na `window`
   domykają drążek, suwak ciągu i przyciski, gdy zdarzenie nie trafiło w swój
   element. `pointerdown` w pole tekstowe zwalnia klawisze.
7. **`reset()` i `setEnabled()`** jawnie zerują **oba** zestawy osi
   (`kbPitch/kbRoll/kbYaw` i `tPitch/tRoll/tYaw`), flagi hamulca oraz wskaźniki
   drążka i ciągu — moduł jest singletonem, więc stan przeżywa restart lotu.

Regresja przepuszczona w całości (bez zmian zachowania):
`consumeActions()` (w tym jednorazowość i autorepeat), gaz skokowy (`Digit7`→0.700,
`Digit0`→0.000), gaz płynny (`Shift` 1 s → 0.4500, `Ctrl` 0,5 s → 0.2250),
hamulce (`Space` i przycisk `HAM`), drążek (`roll −0.707 / pitch −0.707` → 0/0),
przyciski `yawL/yawR/gear/flaps/view`, `setThrottle`, `reset`,
oraz pauza działająca przy `setEnabled(false)`.

---

## 3. ZADANIE DLA AGENTA OD FIZYKI (`src/physics.js`)

> Uwaga: wiem, że masz już polecenie **wzmocnienia tłumienia przechyłu**.
> **Samo wzmocnienie pogorszy sprawę** — człon tłumiący ma odwrócony znak,
> więc większy współczynnik = szybsze rozbieganie się przechyłu.
> Najpierw znak, potem ewentualnie siła.

### 3.1 Błąd główny — odwrócony znak tłumienia (linie 195-197)

Konwencja wyliczona i zweryfikowana numerycznie:
`_rotateLocal(AXIS_Z, φ)` zwiększa `bank` o `φ` (ten sam znak, nie przeciwny).
Zatem `_rotateLocal(AXIS_Z, +sin(bank) * 0.45 * dt)` **powiększa** `bank`.

```js
      // łagodna stateczność: samolot sam wraca do poziomu
      if (Math.abs(ctrl.roll) < 0.05) {
        this._rotateLocal(AXIS_Z, clamp(Math.sin(bank) * 0.45, -0.5, 0.5) * dt);
      }
```

Poprawka — jeden znak minus:

```js
      // Łagodna stateczność: samolot sam wraca do poziomu.
      // UWAGA NA ZNAK: `_rotateLocal(AXIS_Z, φ)` dodaje φ do `bank`, więc żeby
      // TŁUMIĆ przechył, obrót musi iść PRZECIWNIE do bieżącego `bank`.
      // Bez minusa jest to sprzężenie dodatnie i samolot kręci się bez końca
      // po puszczeniu klawisza A/D (zgłoszenie „obrót się zapętla").
      if (Math.abs(ctrl.roll) < 0.05) {
        this._rotateLocal(AXIS_Z, -clamp(Math.sin(bank) * 0.45, -0.5, 0.5) * dt);
      }
```

Zmierzony efekt (A380, 220 m/s, `bank` startowy −20,05°, tłumienie + zakręt):

| t | przed | po |
|---|---|---|
| 1,0 s | −30,95° | −12,84° |
| 5,0 s | −118,22° | −2,12° |
| 10,0 s | −172,84° | −0,22° |
| 20,0 s | −179,92° | **−0,002°** |

### 3.2 Błąd towarzyszący — odwrócony znak skoordynowanego zakrętu (linie 188-192)

Przy okazji: `roll = +1` (klawisz `D`) opuszcza **prawe** skrzydło
(`right.y = −0.3429` po 0,5 s) — czyli `_rotateLocal(AXIS_Z, -ctrl.roll * …)`
w linii 183 jest **poprawne**. Natomiast getter `bank` zwraca wtedy wartość
**ujemną** (`−20,05°`), mimo że komentarz nad nim mówi „dodatni = w prawo".

Skutek: zakręt idzie w złą stronę. Izolowany test samego członu zakrętu
(`bank = −20°`, czyli przechył w prawo):

```
t =  1,0 s   kurs 359,1°
t = 10,0 s   kurs 350,7°
t = 20,0 s   kurs 341,3°   <- kurs MALEJE, samolot skręca w LEWO
```

Czyli **klawisz `D` przechyla w prawo, ale zakręca w lewo**. Poprawka:

```js
      // Skoordynowany zakręt: przechył generuje zmianę kursu.
      // `bank` jest UJEMNY przy przechyle w prawo (getter liczy atan2(right.y, up.y),
      // a prawe skrzydło idące w dół daje right.y < 0), więc obrót wokół +Y musi
      // iść ze znakiem `+turn`, inaczej przechył w prawo zakręca w lewo.
      const bank = this.bank;
      if (this.speed > 5) {
        const turn = (G * Math.tan(clamp(bank, -1.4, 1.4))) / Math.max(this.speed, 30);
        _q.setFromAxisAngle(AXIS_Y, turn * dt);
        this.quaternion.premultiply(_q);
      }
```

Po obu poprawkach, `D` przez 0,5 s a potem puszczenie:
kurs 0,0° → 2,0° (zakręt w prawo, zgodnie z oczekiwaniem),
`bank` wraca do 0,00° i tam zostaje.

Alternatywa (jeśli wolisz nie dotykać zakrętu): odwróć znak w getterze `bank`
na `Math.atan2(-_right.y, _up.y)` i wtedy **oba** człony zostają bez zmian,
a zmienia się tylko znak minus z 3.1. Ale pamiętaj, że `bank` jest używane
też w `main.js:610` i `vfx.js:1064` (obie tylko przez `Math.abs`, więc bezpieczne).

### 3.3 Czego NIE musisz już robić po stronie fizyki

* **Próg `Math.abs(ctrl.roll) < 0.05` może zostać.** `input.js` gwarantuje teraz,
  że `ctrl.roll` jest albo dokładnie `0`, albo `|ctrl.roll| >= 0.05`, więc próg
  jest spełniany dokładnie wtedy, gdy drążek jest w neutrum. **Nie obniżaj go**
  bez równoczesnej zmiany `CONTROL_DEADZONE` w `input.js:…` — gdyby próg spadł
  np. do 0,01, a `input.js` oddawał 0,02, tłumienie przestałoby się załączać.
* Nie musisz zabezpieczać się przed resztkowymi wychyleniami osi — ich już nie ma.

Dla orientacji, gdyby resztka jednak kiedyś się pojawiła, oto ile obrotu generuje
(A380, `rollRate = 0.70`, `authority = 1.0`):

| `ctrl.roll` | moment przechylający |
|---|---|
| 0,01 | 0,40 °/s |
| 0,02 | 0,80 °/s |
| 0,04 | 1,60 °/s |
| 0,049 | 1,97 °/s |

Po poprawce z 3.1 nawet stała resztka 0,04 jest już równoważona przez tłumienie
i ustala się na `bank = −3,54°` (zamiast rozbiegać się do 180°).

### 3.4 Wzmacnianie tłumienia

Dopiero **po** naprawieniu znaku ma sens strojenie współczynnika `0.45`.
Obecna wartość po poprawce znaku daje: 20° → 2° w 5 s, → 0,2° w 10 s.
Jeśli to za wolno, podnoś `0.45`; `clamp(…, -0.5, 0.5)` można zostawić.
