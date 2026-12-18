# NeurOSA • Faza C • Tryby odczytu pamięci

16 grudnia 2026 • lokalna gałąź feature/fact-lifecycle-phase-c • baza e6ad0fcc15307d4d5a51e0729be3cc2a7e6038af

## Co zmienia się dla klienta

Do planowania trzeba jawnie wybrać ACTIONABLE. Brak trybu zachowuje zgodność ze starszymi klientami i może zwrócić dawny draft. Odpowiedź HTTP takiego recall ma mode HISTORY, legacy true i actionable false. Odczyt historyczny może zawierać treści sprzeczne z obowiązującymi decyzjami. Nie wolno traktować go jako listy działań.

| Tryb jawny | Zasady                                                                                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HISTORY    | Wyszukiwanie fragmentu tytułu lub treści od najnowszego zdarzenia. Wymaga potwierdzenia pochodzenia w projekcie przez MEMORY_WRITTEN lub SOURCE_LINKED. Obejmuje zapisane rewizje, także z archiwum, pomija dokumenty w koszu. Nie obejmuje dowolnych ręcznych edycji bez takiego zdarzenia. |
| CURRENT    | Aktualne, zatwierdzone fakty OPEN po kontroli zakresu oraz dozwolone przypięcia w wolnych miejscach. Dla jawnego subjectId lub dokładnego ID albo aliasu w zapytaniu zwraca też restrictions niezależnie od trafień tekstowych. Pytanie opisowe nie identyfikuje automatycznie podmiotu.     |
| ACTIONABLE | Wymaga zakresu. Wyłącznie aktualne OPEN o wyniku ELIGIBLE. Brak identyfikacji, konflikt rewizji, wymagane zatwierdzenie, wykluczenie, zamknięcie i zastąpienie nie dopuszczają do wyników. Przypięcie nie dodaje dokumentu niezwiązanego z zapytaniem.                                       |

We wszystkich trybach jawnych wymagany jest projectId. Brak scope dla HISTORY i CURRENT oznacza ALL_ACTIONS. Referencje zawierają m.in. status, subjectId, factId, eligibility, sourceCurrent i actionable. Nawet przy statusie OPEN samo HISTORY lub CURRENT nie daje actionable=true. Ograniczenia podmiotu mają pierwszeństwo. Wynik ACTIONABLE jest kandydatem do planowania, a nie autoryzacją wykonania. Brak trafień nie dowodzi braku zakazu.

## Wywołania

POST /api/v1/brain/recall z uwierzytelnieniem dotychczasowego Brain API. Pola polityki umieścić w JSON.

```json
{
  "query": "follow-up",
  "mode": "ACTIONABLE",
  "projectId": "osa-sales",
  "scope": "FOLLOW_UP",
  "includeCore": true,
  "limit": 1,
  "maxChars": 12000
}
```

Przy includeCore=false odpowiedź zawiera memories z ograniczonym zestawem pól dokumentu i referencją. maxChars ogranicza tekst kontekstu, nie surowe dokumenty. GET /api/v1/documents z q, mode, projectId i scope stosuje tę samą selekcję. Do replay służy wyłącznie HISTORY z includeCore=true i sourceRevision złożonym z documentId i revision.

```ts
const policy = { mode: "ACTIONABLE", scope: "FOLLOW_UP" } as const;
const ctx = await client.recall("follow-up", 12000, {
  ...policy,
  projectId: "osa-sales",
  limit: 1,
});
const session = await client.startSession("osa-sales", "follow-up", undefined, 12000, policy);
const fresh = await session.recall("follow-up");
await session.complete([]);
```

SDK weryfikuje tryb, projekt, zakres i referencje decyzji. Odrzuca starszą odpowiedź przy jawnym żądaniu trybu. Sesja SDK zachowuje politykę i sprawdza aktualny stan przy każdym kolejnym recall. W MCP neurosa_start_session oraz neurosa_recall przyjmują pola polityki. Każde osobne narzędzie MCP wymaga ponownego jawnego wyboru polityki.

## Ścieżka decyzyjna

- packages/neurosa-workspace/src/lifecycle.ts, recallSnapshot pobiera zweryfikowany stan i zbiór podmiotów objętych ograniczeniami. Ocena pojedynczego faktu i zbiorcza korzystają z evaluate.
- packages/neurosa-workspace/src/knowledge.ts, SharedKnowledge.recall działa w jednej transakcji. Tworzy zbiór dopuszczonych dokumentów przed FTS, filtrowaniem przypięć i budżetem tekstowym.
- packages/neurosa-storage/src/index.ts, searchDocuments stosuje listę ID przez json_each w WHERE przed ORDER BY i LIMIT. Globalne statystyki BM25 nadal pochodzą ze wspólnego indeksu.
- packages/neurosa-brain-api/src/index.ts, readMode i route walidują wejście i obsługują obie postaci odpowiedzi. Interfejsy SDK i MCP korzystają z tej samej usługi.
- Cykl życia wprowadza się metodami domenowymi Fazy B. Sam tekst „wykluczony” nie tworzy ograniczenia. Rejestracja i kontrola dotyczą właściwie przypisanej rewizji. Wpisy bez klasyfikacji nie są kandydatami do działania.

## Granice gwarancji

Projekt jest filtrem logicznym, a nie potwierdzeniem uprawnień użytkownika. Dawne endpointy dokumentów i niejawny tryb mają dotychczasową widoczność. Archiwalna treść, kopie w innych systemach, stary kontekst sesji oraz samodzielna interpretacja tekstu przez model pozostają poza gwarancją. Zawartości poszczególnych zdań w dopuszczonym dokumencie nie klasyfikuje się oddzielnie. Weryfikacja nadal odczytuje pełny ledger i dane źródłowe. Nie ustalono wydajności produkcyjnej.

Faza D powinna wymusić kontrolę uprawnień i ponowną ocenę przed skutkiem zewnętrznym. Nie wykonano kontaktu z firmą, wywołania modelu, wdrożenia ani migracji danych produkcyjnych. Cofnięcie samej Fazy C do kodu B nie wymaga zmiany schematu V4. Po cofnięciu wstrzymać planowanie zależne od nowych trybów.
