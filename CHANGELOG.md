# Changelog

Newest first. Each release is a `## vX.Y.Z (YYYY-MM-DD)` section, and the release notes on GitHub are
that section. Written for the people using the app: what changed for them, short.

## v0.4.0 (2026-12-22)

The bugs you reported first, then the things you asked for most: your own recipes in the search, a proper fasting page, goals for vitamins and minerals, and meal photos you can talk to. Thank you!

**New**
- Type "2 eggs and toast" or "200 g rice" into the food search: it understands the amounts and the slices, and one tap brings you to the finished list to check and log. No AI needed.
- Your own recipes and saved meals show up when you search for a food, above the catalogue. It works offline and finds a recipe by its ingredients too. Long lists have their own search field. (#133, thanks @yanxunluzhu)
- A photo for each recipe: add, replace or remove it in the recipe, and see it there and in the Recipes list. Where it was taken is removed from the file, and only you can see it. (#198)
- Tags for recipes and saved meals, to filter the lists. Saved meals can be renamed now. (#130, thanks @traxxo)
- Fasting has its own page: past fasts with their average and longest, start or end at another time, any goal from 1 to 168 hours or none, a note, and an optional mode that starts by itself from what you log. The settings moved out of Drinks into Settings, Fasting. Your fasts so far are kept. (#129, thanks @Gitoffomalawn, and semag_99 and seals187 on Discord)
- Your own goals for vitamins, minerals and everything else, with a minimum, a maximum or both: Settings, Daily targets. They show on Today under More nutrients and count in the vitamins report. (#101 and #160, thanks @Gitoffomalawn and @jessicamrbr)
- Meal photos: add a note about what the photo cannot show, type the weighed total, or say what is wrong and let the AI look again. A food without a match can use the AI's own estimate, marked as one, and "Only my own foods" keeps the AI to foods you added. (#69, thanks @heller-adrian, @2104k0 and @jeroenwjb)
- Bring your own recipes and foods from another app: Settings, Import from another app. Fill in the template, see what comes over and which ingredient becomes which food, and undo it with one tap. (#163, thanks @steffen-heublein)
- No numbers for a meal and no AI set up? Quick entry copies a question for the AI chat you already use, and the answer you paste fills in the numbers. (#142, thanks @Borgna02 and @DavidGomez-dev)
- The week can start on Sunday or Saturday: Settings, Language & units. (#139, thanks @Drawmonster)
- Put your meals in your own order and give each one an icon: Settings, Meals. (#119, thanks @victorjagu)
- A product from Open Food Facts can be updated by hand: open it, Estimate & source, "Get the latest from Open Food Facts".
- Barcode scanner: a light for dark kitchens and shelves, in the apps and in browsers that allow it.
- No product for a barcode? Besides adding it for yourself there is now a link to add it to Open Food Facts, so others find it too. (#188, thanks @unabomberlive)
- The "usually with" suggestions on Today can be switched off. (#143 by @Borgna02, thanks!)
- A drink's strength from Open Food Facts counts as grams of alcohol. (#146 by @Borgna02, thanks!)

**Changed**
- Recipes from a link read far more of their ingredients: spoons, cups and pinches in every language, 150 ml of milk or 3 tablespoons of oil come over weighed, and baking powder, cinnamon, yeast, tomato paste and many more are found in your language.
- Olive oil, butter and other foods no longer come up first as an entry without calories.
- Everyday dishes and drinks come up first by their plain word: lemonade no longer starts with vodka, a cookie with raw dough, or Mineralwasser with peanut butter. German compound words are understood too, like Kartoffelsalat, Tomatensuppe or Trutenbrust.
- The + sheet offers the meal you chose as it was yesterday, also when other meals are logged already. Before it only repeated the whole day, and only on an empty one.
- Eat again: yesterday's dinner typed in this morning no longer counts as eaten today.
- On a slow connection a meal can no longer be copied from yesterday twice: it is not offered again until the copy shows.
- "Same as yesterday" adds only what is not in the meal yet. A lost connection, a second tab or a second tap can no longer put it there twice.
- Copying a meal to several days: when one day fails, a second try no longer puts the meal anywhere twice, and Undo takes back all of it.
- With a planned meal still open, "Repeat yesterday" for the whole day is not offered: it would have brought that meal a second time.
- With the largest text on a narrow phone you can read the barcode you type, and the save button keeps to one line.
- The summary API has the water of each day, so your own dashboard can read it. (#183, thanks @johnLee1501)
- The welcome shows each meal with the icon it has in the app, and meals around training have a dumbbell in every language.
- French: question marks and colons stay on the line of their word.
- While your server restarts behind a proxy (502, 503, 504), the app works as it does without a connection: what you log waits and is sent once, and a line says that the server is not reachable. In a browser with https the last screens open too.
- Fixed: if the server stopped in the very moment it saved an entry, sending it again could log it twice. An entry and the note that it has arrived are now saved together.
- Fixed: after a session ran out, the next person to sign in on the same browser could see days of the account before while the server was not reachable.
- Fixed: a wrong password when changing the password or deleting the account sent you to the sign-in page. Now it says that the password is not right. Deleting the account also removes the days kept on the device.
- "A plate of pasta" or "2 portions of rice" now begins with a cup for each instead of 100 g, a handful with 30 g. It still says the amount is assumed, so you can correct it.
- Fixed: describing a meal or importing a recipe no longer takes spaghetti for a squash, penne for cayenne pepper or "1 portion" for a leek, and a recipe's pasta counts as dry. A can of tuna is the usual can, a Red Bull the small one, and red wine, peeled tomatoes, pizza salami, diet coke and a hard-boiled egg are found in more languages. "Half a plate" is half, a portion of butter is a spoon, and cola, juice and iced tea by the decilitre or millilitre come with their amount.
- Search finds more of what people eat every day: goulash, fish fingers, rice pudding, dumplings, strawberry jam, scrambled eggs in Portuguese, a boiled egg in Italian, and "strawberry" starts with the fruit instead of a milkshake.
- Fixed: if the database restarted while somebody was saving, the server could stop answering until it was restarted too. Now it opens new connections by itself.
- Fixed: one entry that your server could not save held up everything logged after it. Now the rest is sent, and that one is tried again.
- Signing out without a connection to the server says that it did not work, instead of looking signed out.
- When your server has a problem, the app says so instead of "Something went wrong", also at the start and in your own language.
- Linking openGym says why it did not work (no https, no openGym at that address, an old code), and the message stays under the button. The code for the other direction is now called "Show food in openGym".
- A recipe page that cannot be opened says what to do instead: copy the ingredients and paste them as a list.
- New recipe: link, list and ingredients come right after the name and portions. Cooked weight and tags, both optional, moved below.
- Own supplement: the name comes first, as with a food.
- Meal plan: the form starts with a meal that is not on the plan yet.
- Statistics: the note under the averages explains only what is on the screen.
- Settings, Training days: shows the calories of a training day and a rest day, not only the difference.
- Weight trend: goes by the last three weeks like openGym, with two decimals, so both apps show the same number. Before it was six weeks here. (#186, thanks @Gitoffomalawn)
- The title of a tab follows the screen every time. Now and then it stayed at "openNutrition".
- A recipe tells you which ingredients still need a food or an amount and takes you there. Before, they were left out on save without a word. The arrows next to an ingredient swap the food and keep its place and amount.
- A recipe says what a portion has right at the top, and Save is in reach as soon as you change something.
- Settings, Account: this device comes first, older ones are one tap away, and signing out the others asks before it does.
- Settings, Your data starts with your exports. Connecting openGym is one row below them.
- The shopping list remembers what you ticked off when you leave it, and an empty one takes you straight to planning tomorrow.
- The + sheet says which meal and day it logs to, and you can change both right there. It also shows your last weight.
- "Repeat yesterday" in the + sheet is there only while the day has no food, so breakfast no longer ends up in it twice.
- Today stays put after your first food of the day: "What fits now" has moved below your meals. It also leaves out foods with hardly any protein when protein is what you need.
- "Usually with" no longer offers what you already had today in another meal.
- A recipe remembers how much of it you logged last: half a portion again is one tap on +.
- One entry is "1 entry", no longer "1 entries", in every language that makes a difference.
- When you add food, recipes you ate lately stand among the recent foods, also in the + sheet.
- When the connection drops just as an entry is saved, the entry is kept and sent later instead of "Something went wrong".
- Import: when a table is a diary with one column under an unknown name, the hint says which column to rename. “Energy (cal)” and “Brennwert (kcal)” are read directly.
- iPhone, diary on this phone only: opening a day, searching and logging are many times faster, and the app starts sooner. It compared all its files after every question.
- iPhone, diary on this phone only: when the phone runs out of space, a save is kept completely or not at all, so the diary still opens. What is logged after that is really saved.
- With your own server the app opens a little sooner: today's diary is asked for together with your account, not after it.
- The + learns at which hour you have which meal. After a few late lunches it suggests lunch at that hour. This stays on your device.
- Supplements: a time you typed counts without a tap on the small +, a new one keeps its amount when you only pick the nutrient, and "Take" has an Undo everywhere. "More" on yesterday's card opens yesterday.
- A recipe you leave without saving is not lost: "Keep editing" brings it back as it was. Foods remembers the tab you were on.
- The search in Settings knows everyday words such as dark, backup, weight or log out.
- The calendar goes as far ahead as you can plan. When you planned something, Today shows the shopping list, and Copy leaves out what you ticked.
- The pace in the weekly check-in is in pounds when you use pounds, and + on an empty goal weight starts from your last weight.
- Tap a weigh-in in the list to correct it.
- Skipping the last setup question keeps everything answered before it, and Daily targets offers to work them out first when none are set.
- A missing product added while logging goes to the day and meal it was opened from.
- A quick entry, a described meal or a changed diary entry that was closed by accident is offered back.
- Nothing found? "Just enter the calories" takes the name along.
- Drinks show their energy, and a tap corrects them.
- Editing your own food is one tap away and says that the diary keeps the old numbers.
- Pounds, fl oz and kJ in drinks, statistics and the texts about targets. Sign-in errors in your language. All four numbers of a food stay visible with large text.
- The recipe tutorial waits for amounts and more ingredients.
- Tap a supplement you took to correct how many, the day or the time. A changed plan you forgot to save is offered once more when you close it.
- Quick taps in Settings all count, also on a slow connection.
- A product you were typing in comes back with "Keep editing" when you leave the form by accident. A portion name without a size is pointed out instead of dropped.
- "Saved" and "Planned" only appear when it really was saved.
- The weekly check-in is decided once, with Undo. "Keep my targets" leaves every target exactly as it is.
- Weekly and monthly averages, and the shared page, leave out the day that is not over yet.
- "In a row" counts the same whatever period you look at.
- Training days: the text now names the real minus on rest days, and says when the week comes out higher.
- An import tells you how many rows it could not read.
- The menu of a meal starts fresh for each meal and day. Saving a meal and then planning it no longer makes two.
- "Plan it for me" leaves room for meals your meal plan already has waiting.
- With large text on a small phone, names in Daily targets, Meals and Stats are no longer cut off or covered.
- The + sheet has the foods to eat again as soon as it opens, nothing moves away under your finger.
- Today shows your food sooner, and Statistics opens faster with a long diary.
- Latte is one of the drinks now, and every drink starts at its own usual size.
- A saved meal suggests a name from what is in it, and the message says where to find it.
- Foods by category: one short list in your language, and inside each one what you eat comes first, then everyday foods. Fruit starts with apples and bananas now.
- Copied a day or a meal without a connection by accident? Undo is there now as well.
- Your very first food: common foods to tap are right on the screen, without buttons for a list that is still empty, and each of them is found on every server.
- One letter off is fine now, also in short words: "aple" finds apples, "bred" bread, "tomto" tomatoes.
- Food search in other languages puts the plain food first: "pan" finds bread before sweet pastries, "riso" white rice before black.
- Protein, carbs and fat next to the calories in every food list, on your recipes, saved meals and the meals on Today. (idea from Discord, thanks!)
- One tap less: the + for "same portion again" is on search results you have eaten before, on recipes (one portion) and on saved meals. Tap a saved meal to rename or tag it.
- Add food shows your foods higher up: fewer rows of buttons above them. After you log a food, tap the search and type the next one, no need to clear it. Enter on the keyboard logs the amount, and what is over the day's target is no longer listed under "Left".
- The tick on the keyboard also saves a drink, your weight and your goal weight.
- Today shows a new account one next step instead of a list of five, and explains the protein meals when you tap them. Your meals sit higher.
- Search and Today stay quick with a year of meals.
- Tabs and buttons no longer run into each other on small phones or with large text, and the bar is slimmer on a phone held sideways.
- Editing or copying a product keeps its vitamins, minerals, alcohol, allergens and further portions. Drinks have a field for % vol, and the form offers the energy its macros add up to. (#116)
- Editing a recipe keeps an ingredient whose food was deleted, with its old numbers, until you pick another food for it.
- Undo after every way of logging food and drinks. Offline too, except for a copied day or meal.
- The first start ends at your first meal, with everyday foods to tap. A slip in height or weight is named.
- A scanned product starts with the portion you had last time, and favourites have the + too.
- A quick entry with a wrong name or number can be corrected from the diary. (#116, thanks @Borgna02)
- Supplements without a time show on Today too, and one tap takes them. (#178, thanks @Gitoffomalawn)
- Looking for an ingredient starts with your recent foods and can search online, like the food search. (#179, thanks @Gitoffomalawn)
- Online results come into view by themselves, and a short word like "oat" no longer brings chicken.
- Bars instead of rings on Today, if you like them better: Settings, Today screen. (#167, thanks @alfredayeye)
- All nutrients of one meal: tap the three dots next to it on Today.
- Split a logged recipe into its ingredients, to change or leave one out this time: tap it on Today.
- Recipes have a field for the preparation and your notes, and open the page they came from. (#180, thanks @Gitoffomalawn)
- Recipes show what each ingredient brings. (#144, thanks @Tomikbobi)
- "Add your own supplement" is at the top of the supplement search and keeps the name you typed.
- The food search knows more everyday words in German, French, Italian, Spanish and Portuguese, one or many of something, and British names like prawns. A typo in a two-word name finds the right food.
- Portions like "1 slice" or "1 cup" are translated in every language, not only German.
- Scan a supplement: a known barcode opens it, a new one starts the label form with the code filled in. The form can also add the energy its macros add up to. The number of servings stays, even without a time. (#124)
- "Show more" in the food search adds to the list instead of replacing it.
- On a phone held sideways, Add food shows your foods without scrolling.
- Charts in Stats are easier to read: always a few round numbers at the side, also when your weight hardly moves. The check-in only names what is still missing.
- Meal photos split a mixed dish into its ingredients, and plain foods come first when matching. (#103 and #104 by @jeroenwjb, thanks!)
- "Describe a meal" works out calories and macros step by step before it answers.
- The period picker in Stats stays at the top while you scroll. (#150 by @Borgna02, thanks!)
- "Eat again" starts with what you usually have at that meal, and puts what you already had today last.
- Tap a saved meal to see what is in it, then log it from there.
- Moving an entry says where it went, with Undo. Messages use the short name of a food.
- Amounts say what they weigh together: "2 × egg (101 g)".
- A food you just deleted is not suggested again right away. Your own foods say they are yours.
- The diary on an Android phone opens faster.

**Fixed**
- Without a server, and on a server without sign-in, the app starts in the language of your device instead of English, meal names included.
- The food search knows more everyday words in German, French, Italian, Spanish and Portuguese: pommes de terre, haricots verts, yogur natural, Kartoffelstock, parmigiano and many more. "Potato" lists the plain potato before the hash browns. What you already eat stays on top.
- Describe your meal: rice, pasta, potatoes and beans count as cooked in every language, not only in English and German. "150 g feijão" used to log dry beans.
- Describe your meal and recipe links: "2 eggs" are two eggs and "10 grapes" ten grapes. Some foods were counted in cups. Where a food has no piece, you say how much it was.
- First setup on a phone from the US: a weight typed in kilos could turn into pounds when the server answered late.
- Meal photos: a food of your own is only suggested first when it really is that food. A tuna salad could be taken for the pomegranate salad you saved, and "Thonsalat" did not find your "Thunfischsalat" (#182).
- On a slow connection the app no longer starts in English for a moment when yours is another language, and it changes over by itself when the language could not be loaded at first.
- A setting you change right before leaving the page is kept, and "Keep editing" always brings back the right form.
- A saved meal can be logged again after one of its foods or recipes was deleted. Its numbers were still there all along.
- The tutorials wait until you really logged, saved or added something, and end where you find it. The app tour is shorter.
- Android: on a busy phone one press of the back button could close a sheet and leave the page as well. Now it does one or the other.
- What you drink with a meal counts toward your water goal in every language: Vollmilch, Orangensaft or thé vert were left out. Porridge, soup and tuna in water no longer count as a drink.
- Importing a table from another app works with French, Italian, Spanish and Portuguese column names too, and its meals land in the right place. A "Petit déjeuner" used to end up in the snacks.
- Android, on this phone only: after the phone went off without warning (empty battery, crash), the app could stay on "Opening your diary" and never open again. New files are now made safe first, and a diary stuck this way can open again after the update.
- On this phone only, Android: "Your diary did not open" could come up when the system made the screen anew at the wrong moment (another text size, or just after the phone started) and stayed until you closed the app.
- On this phone only: if the database stops while the app is open (a full phone, too little memory), the app opens it again by itself. Before, it stopped answering until you closed the app, and could show an empty day.
- On this phone only: if the diary cannot be opened, the app says so and offers to restore a backup, instead of "Something went wrong".
- Searching Open Food Facts by name works again. They switched off the old search for apps, so it failed for everyone.
- "2.000" typed with a thousands separator is two thousand, not 2. (#154, thanks @matheushrc)
- Products from Open Food Facts are checked again when you scan them and they are older than a week. (#135, thanks @KuanKan410)
- Food search is much faster with a large catalogue. (#118, thanks @COACH-MARC and @victorhobdev)
- Searching for a few odd words, like "constructor", no longer ends in an error.
- French names with œ, like œuf and bœuf, are found, typed either way.
- Logged with a bad connection, then changed or deleted before it had gone through: the change is kept now. Before, the deleted food could come back, or the old amount.
- Logged without a connection, and the meal it belongs to was removed on another device meanwhile: the entry is kept, in your snacks or last meal, instead of being refused.
- A pasted AI answer is read more reliably: "1,200 kcal" is 1200 and no longer 1, a total under the foods is not added again, and tables, one value per line, kJ and the words of all app languages are understood.
- Copying a day also brings the food of a meal you have since removed from your settings.
- A planned meal you will not eat today: tap the × and it is gone for that day only, the plan stays. Travelling? Pause the plan from one date to another. (#170, thanks @weygu)
- Undo after deleting brings the entry back exactly as it was: its place, its time, its numbers and its tick in the meal plan. The same goes for a supplement you took.
- Searches in Cyrillic and other scripts find foods with such names, instead of random ones. (#161, thanks @yarkolife)
- The weekly check-in says what it is still waiting for, instead of "0 more days". (#110, thanks Semag)
- Meal photos find foods whose main name is not English. (#155, thanks @alexis-morain)
- Meal photos understand AI servers that answer in several parts, such as Mistral's reasoning models. (found by @alexis-morain in #157, thanks!)
- "Use on this phone only" really works without internet: what you log is saved at once instead of waiting for a connection.
- Undoing an import no longer takes along meals you copied from it, or a weight you typed over an imported one.
- Saving a meal photo twice by a double tap no longer logs it twice.
- Editing a recipe no longer erases its notes.
- Food logged offline keeps the time it was logged, and saved meals can be logged offline.
- Android: the back button closes an open sheet first instead of leaving the page.
- The microphone in "Describe a meal" works in browsers again, and is hidden in the apps, where it never did.
- A supplement taken on a day without food counts, in the rings and in what is left when you add food. "Nothing logged yet" only shows for a new account. The first week and month in Stats are shown whole. (#122, #123 and #148 by @Borgna02, thanks! Also #174, thanks @Gitoffomalawn)
- Searching Open Food Facts no longer takes the whole screen down when something between the app and your server, such as a proxy, answers with something unexpected. You see an error next to the search instead.
- The weekly check-in counts a fast of 24 hours or more that you recorded, even with nothing eaten. Those days were skipped, which made your burn look too high. Automatic fasts do not count, they could be days you forgot to log.
- Small phones: long words no longer run out of the buttons on Add food, and no cut-off words next to the rings.
- Android, on this phone only: closing the app during its very first start could leave it unable to open ever again. It now starts over by itself, also if that already happened to you.
- On this phone only: restoring a backup keeps your diary until the restored one is ready. If the app closes in between or the phone is full, nothing is lost.
- French: the app now says "tu" everywhere.
- "This screen did not load" shows what went wrong, so a screenshot helps to find it.
- API: pausing a supplement no longer resets its favourite and its "counts toward totals". (#164, thanks @toaksoy)
- Self-hosting: the Swiss import says so when the workbook is not the German one, instead of importing nothing. (#114, thanks @TheJotra and @victorhobdev)
- Self-hosting: invites from the command line work in Docker: `docker compose exec app node invite.mjs "Name"`. (#131, thanks @qdii)

## v0.3.3 (2026-12-13)

Mostly fixes from your reports, better starting targets after a long review from a lifter in Discord, and a few of your ideas. Thank you!

**New**
- A short app tour, offered once after the setup: 12 stops on the real screens, from the rings to Look & Today. Plus three tutorials (log your first meal, make a recipe, set up supplements), all again from Settings, Tutorials. Nothing is logged by the tour itself, and nothing leaves your phone.
- Swipeable things show it once: the first diary entry, food or supplement row slides a little and springs back, and the overview nudges sideways. Not with reduced motion.
- Plans changed? Tap the training or rest chip on Today to swap that one day; tap again and it follows the schedule. Works with fixed days and with openGym. (#91, idea and first version by @viswavishu, thanks!)
- Add food shows what is left of the day (kcal, protein, carbs, fat) under the meal and date, so you no longer scroll back to the rings while logging. (Discord, thanks drakwen!)
- Today's overview is yours: put up to 4 more tiles next to the rings (fibre, water, fat, sugars, sodium...), choose which nutrients open under More nutrients and in what order, and switch off the protein-meal dots (Settings, Look & Today, Today screen). Nothing changes until you do. (#100, thanks @Gitoffomalawn, and drakwen on Discord)
- Today is shorter: your goals sit next to the rings instead of under them, so the meals come up a third sooner. Prefer the big numbers? Settings, Look & Today, Today screen, Compact overview off. The supplements on Today fold to one line ("2 of 4") with a tap on their title, and stay folded. (Discord, thanks drakwen!)
- Duplicate a recipe, from the recipe or from the Recipes list. (#86, thanks @Borgna02)
- Supplement history rows have a one-tap repeat. (#88, thanks @Alex-Keyes)
- Personal tokens can read what you pick: daily totals, the coach view (foods, notes, measurements, check-ins), or both. The summary API now has fibre per day and the fibre target. (Discord, thanks shaee5528!)

**Changed**
- Starting targets: the pace is a share of your body weight now (losing 0.25, 0.5 or 0.75 % a week, gaining 0.1, 0.15 or 0.25 %), so it fits a 50 kg and a 120 kg person alike and slows down as your weight changes. The activity factors are lower (they put lean people well over what they burn), fat starts at 0.8 g per kg and protein at 2 g per kg when gaining. The weekly check-in still corrects all of it from what you really eat and weigh. (Discord, thanks drakwen!)
- Stats opens with what steers a diet: your weight with its trend, then how much you eat on average. Logged days, streak and the heatmap moved down. If you sorted Stats yourself, your order stays. (Discord, thanks drakwen!)
- The supplement picks in the setup have fish oil and vitamin B6, most useful first. (Discord, thanks drakwen!)
- Protein meals on Today no longer claim that spreading protein builds more; the dots just show how it's spread. (Discord, thanks drakwen!)

**Faster**
- The app downloads about half the JavaScript on start: each language is its own small file now, fetched when you use it, instead of all nine at once. Biggest difference on older phones. (Discord, thanks drakwen for "feels slow"!)
- Today asks the server for less: the same data is fetched once even when two cards want it, and the days before and after load once the day on screen is there.

**Fixed**
- Editing or deleting your own product from a direct link no longer leaves the app afterwards; it goes to Foods.
- Self-hosted with Docker Compose: the `.env.example` said `AUTO_MIGRATE=false`, which overrides the image, so servers set up from it never migrated on start and 0.3.2 broke the diary ("column saved_meal_id does not exist"). It now says `true`, and a server whose database is behind says so in its log with the fix. **Already set up? Change `AUTO_MIGRATE=false` to `true` in your `.env` (or run `docker compose --profile tools run --rm tools npm run db:migrate`) and restart.** (Discord, thanks andi242, seals187 and zkssyth!)
- Targets you set from a past date now cover every day up to today, also the days that had later targets. The editor says how many it replaces. (#94, thanks @OrlandoHVProg)
- Training-day targets that follow openGym switched off, because openGym leaves free days out of its plan and every listed day looked like training. Free days count as rest now. (#90, found and explained by @viswavishu, thanks!)
- Open Food Facts import: a product with one value per 100 g and the rest per serving keeps its energy and macros, a re-import without energy no longer wipes the numbers a product had, and a stray NUL character in the dump no longer stops the import. (#89, #83, thanks @OrlandoHVProg)
- A nutrition label photo with values per serving and no weight for the serving (US labels in cups) fills the form and asks for the serving size, instead of "No nutrition table found". (Discord, thanks redoctober31983!)
- iPhone: if the app ever ends up zoomed in, it goes back as soon as the keyboard closes or you return to the app. Today's header keeps its buttons on screen at the largest text size. (TestFlight)
- Android: the Settings title and the meal and date pills on the add page are no longer cut by the status bar fill. (#79 and #106, thanks @KuanKan410 and @bridenspence-wq)
- Android: on phones whose WebView reports no status bar, Today's title no longer sits under the clock. (Discord, thanks drakwen!)
- Your own server: `docker stop` stops it at once and cleanly (the database is closed first) with exit code 0, instead of waiting 10 seconds and killing it. (Discord, thanks giannello!)
- Chinese search finds names with rare Han characters too. (#78, thanks @KuanKan410)

## v0.3.2 (2026-12-08)

Your ideas from Discord, GitHub, TestFlight and email, a handful of iPhone fixes, and Chinese, both Simplified and Traditional. Thank you!

**New**
- A meal plan you tick off: put your saved meals on set weekdays (a meal's ··· menu on Today, or Settings, Meals, Meal plan). On those days each one waits in its meal on Today, and one tap on its circle logs it. (An idea sent by email, thank you!)
- Recent has a second order, Most often: the foods you log most in the last 90 days with how many times, and in a meal that meal's favourites. (#61, idea and first version by @Borgna02, thanks!)
- Open Food Facts can search in your country: pick it in Settings, General, and searches offer "Search in Italy" next to "Search everywhere". (#59, idea and first version by @Borgna02, thanks!)
- Make a recipe from a meal: in a meal's ··· menu, its foods become the recipe's ingredients, and one portion of the recipe can take their place in the diary. (#53, idea and first version by @Borgna02, thanks!)
- Stats is yours to arrange: hide the cards you never look at and put the rest in your order (Settings, Look & Today, Stats screen). (#47, thanks @seals187)
- Setup asks in your units: a cm · kg / ft · lb switch right where you type height and weight, with height in feet and inches. Browsers set to the US start in feet and pounds. (An idea sent by email, thank you!)
- Copy your day as text, at the bottom of Today, to ask any AI chat what it thinks.
- Describe your meal reads an answer pasted from any AI chat (lines, JSON or CSV) and logs it. "Copy a prompt" gives the chat the format.
- Number fields select their value when you tap them, so you just type the new one. (#54, thanks @Borgna02)
- Imports make foods of their own from rows with a weight, so they turn up in search and "Eat again" works. (#52, thanks @Borgna02)
- Simplified Chinese, with Chinese food search. (#50, thanks @KuanKan410)
- Traditional Chinese, on the same Chinese search, with Taiwanese food names and amounts. (#49, thanks @kcwang-tw)
- Server admins can import the Taiwan Food Nutrient Database (`npm run import:tfda`). (#48, thanks @kcwang-tw)
- A food with gaps (a scan without carbs, say) can be copied and filled in as your own: "Gaps? Copy it and fill them in" under its numbers. Your copy keeps the barcode, so the next scan finds it. (TestFlight, thank you!)

**Fixed**
- The swipe back from the left edge works in the iPhone app. (#44, thanks @loewe312)
- The goal screen shows your own ring colours. (#45, thanks @loewe312)
- iPhone: tapping a text field no longer zooms the whole app in and leaves it there, cut off on the right. (#65, thanks @hariharan-ingersal, and TestFlight)
- iPhone: the strip under the clock above the search bars is filled, so the list no longer scrolls by behind it. (TestFlight)
- Linking openGym from its web page works when openGym runs on its own subdomain, without setting OPENGYM_URL. (#70, thanks @ke5jzm)
- USDA survey foods offer real portions ("1 large") instead of codes like "60710". Server admins: rerun `npm run import:usda` to fix the stored ones.
- Describe your meal and meal photos pick a food you saved yourself before a catalogue entry with a similar name, also when yours is named in your own language. (#69, thanks @2104k0)
- The camera icon and "Start camera" sit properly centred on the Scan barcode screen. (#72, thanks @Alex-Keyes)
- Chinese search finds rarer characters too. (#73, thanks @KuanKan410)

**Your own server**
- Import a food table of your own from CSV (`npm run import:csv`, see docs/data-sources.md): regional foods, a national table, with its licence shown on the about page. (#64, idea and first version by @crackedpotato007, thanks!)
- Migrations 0019 and 0021 (Chinese search keys) and 0020 (diary entries remember their saved meal) run on start with AUTO_MIGRATE.

## v0.3.1 (2026-12-06)

The first update of the public beta: what you reported in the first two days, and the first pull requests from the community. Thank you!

**Get it**
- Android: the APK on this release and on opennutrition.ch, or the Google Play beta.
- iPhone: the TestFlight beta.
- Your own server: `docker compose pull && docker compose up -d` (compose now uses the GHCR images).

**Fixed**
- Saving works over plain http on a home network address (it failed with "Something went wrong").
- An IP address in APP_URL no longer breaks the openGym link and the progress page.
- A database password with # @ / ? % works.
- Imports no longer count a day twice because of a "Total" row.
- Text size applies at once on the iPhone, and the iPhone no longer zooms in on small text fields.
- Label photos keep sugars and saturated fat.
- The Open Food Facts bulk import reads the current export again; impossible values get a warning.
- Fibre, sugars and starch sit under carbs, the fats and omega-3s under fat.
- Drinks follow Imperial: fl oz everywhere, reminders included.
- Eggs, bananas or a slice start at one piece instead of 100 g.
- The weight field keeps its focus in the setup.
- Vitamins no food states show "–" instead of "0 µg".

**New**
- Sign in on another device with a one-time code (Settings, Account): handy for the phone apps.
- Edit and delete your own products and supplements.
- Add a product with the values per serving, as printed on the label.
- Recipe ingredients by barcode, scanned or typed.
- Your own protein, carbs and fat split in %, and a measured resting energy instead of the formula.
- Bold ring colours and your own colour.
- The Navy body fat estimate says what it still needs.
- Imports from FatSecret (Detailed report, any language) and Lifesum.
- Vietnamese.
- Photo analysis: a bowl of rice is matched as cooked rice, not dry rice.
- Link openGym says when it needs a server, or when the server does not allow openGym's address yet.

**Thanks** to everyone who reported, and to @rafael-sant-ana, @tapanmeena, @kcwang-tw, @Borgna02, @videejay and @cbao97 for their pull requests.

## v0.3.0 (2026-11-30)

The first release on GitHub, and the version the public beta starts with on 5 December.

**Get it**
- Android: the APK on this release and on opennutrition.ch, or the Google Play beta.
- iPhone: the TestFlight beta.
- Your own server: Docker images on GitHub Packages, `ghcr.io/duartesantos8/opennutrition` and
  `ghcr.io/duartesantos8/opennutrition-tools`, for amd64 and arm64.

**New in the apps**
- Use on this phone only, now on the iPhone too (from TestFlight build 4): no server, no account, the foods built in.
- The barcode scanner reads codes on the phone itself. Google's ML Kit is gone, so nothing about a
  scan goes to Google.
- Health Connect on Android, like Apple Health on the iPhone: what each logged day adds up to is
  written there when you switch it on (energy, nutrients and water). Nothing is read back.
- Android APK updates download by themselves and install with one tap; one download at a time, only
  complete files, cleaned up afterwards.
- The app shows which server it uses, checks it live, and lets you change it before signing in.
- A start animation: the kiwi builds itself while the app starts.
- A Google Play build without the updater and exact alarms.

**On the server**
- Settings shows the server's real version instead of 0.1.0.
- The demo script can sign up on an invite-only server.

**Project**
- New README and documentation: self-hosting, configuration, phone apps, how targets are worked out,
  FAQ, contributing, security, privacy, notices.
