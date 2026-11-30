# Changelog

## [4.2.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v4.1.0...artist-mcp-v4.2.0) (2026-11-30)


### Features

* **hosted:** seal tokens, task pages and the write log in Node (0024 A and C, phase 1) ([e43c3b9](https://github.com/ManudotaORG/artist-mcp/commit/e43c3b91876168cdfcf4173167f26ad70a835f2a))


### Bug Fixes

* **audit:** create the local write log readable by its owner only ([42c1992](https://github.com/ManudotaORG/artist-mcp/commit/42c1992f7ecf4ff8398227d4bd40faa9ba12f492))
* **hosted:** address the review of sealing in Node ([ae74efd](https://github.com/ManudotaORG/artist-mcp/commit/ae74efdaa62d2057d3186dadd22e7bf4a4165775))
* **mcp:** delete the descriptions that contradict the grant or the code ([5775996](https://github.com/ManudotaORG/artist-mcp/commit/57759964260d9ecdb68687c59d544d9be063ec1c))
* **mcp:** delete the descriptions that contradict the grant or the code ([a525a27](https://github.com/ManudotaORG/artist-mcp/commit/a525a278e91e97701b25af3c50f0d00dda8b698b))
* **mcp:** say how a deleted event comes back ([7d4751a](https://github.com/ManudotaORG/artist-mcp/commit/7d4751ad99fad0c67409d4adb8459304fd90c199))


### Performance Improvements

* **mcp:** custom rules pass over tasks, project types and divergence ([d433f29](https://github.com/ManudotaORG/artist-mcp/commit/d433f29137ef55e7d1b3358282429c88e32dd559))
* **mcp:** cut the briefing's patch and intake policies ([809dbdb](https://github.com/ManudotaORG/artist-mcp/commit/809dbdbf992c8b72e884d4c177e1b380a76d44ba))
* **mcp:** cut the briefing's patch and intake policies ([ec5e66a](https://github.com/ManudotaORG/artist-mcp/commit/ec5e66a448bddee731e3cc6b19b7395a143df98b))

## [4.1.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v4.0.0...artist-mcp-v4.1.0) (2026-11-29)


### Features

* **mcp:** tell clients which tools read, add or can destroy ([7f45b07](https://github.com/ManudotaORG/artist-mcp/commit/7f45b071bc9099363e51aa4aab32ca7c8b5cf7df))
* **mcp:** tell clients which tools read, add or can destroy ([4904e49](https://github.com/ManudotaORG/artist-mcp/commit/4904e49d90732230eecc27b544df0e4854101c69))


### Bug Fixes

* **calendar:** refuse invitations and series on reschedule too ([006fd0c](https://github.com/ManudotaORG/artist-mcp/commit/006fd0ca23d0fc1bc9d6bdbb5bae4fd18a0412d2))
* **calendar:** refuse invitations and series on reschedule too ([856b912](https://github.com/ManudotaORG/artist-mcp/commit/856b9120265599335f0481b65b2552da701ea3a9))

## [4.0.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v3.0.0...artist-mcp-v4.0.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* the package requires Node 24 or newer. Node 20 is out of support and 22's ends on 2027-04-30. npm on an older Node warns at install and does not refuse.
* **0019:** retire the OneNote edit preview

### Features

* **0019:** expect, the stale-state guard that needs no person ([cf3a014](https://github.com/ManudotaORG/artist-mcp/commit/cf3a01455f57904fa24600cb6d79e0f5cc5a85a3))
* **0019:** replace and insert record before they write; Microsoft disconnect forgets ([dc30be6](https://github.com/ManudotaORG/artist-mcp/commit/dc30be6d8cc930f5667ebf53a216901b14436fa3))
* **0019:** retire the OneNote edit preview ([490a970](https://github.com/ManudotaORG/artist-mcp/commit/490a970f1855df51ffdddbe9f980e36db1291c05))
* **0019:** undo_write reverses inserts and replaces ([5eeafdc](https://github.com/ManudotaORG/artist-mcp/commit/5eeafdcb4e3bf480c91d38408c3166b1304070e4))
* a Google disconnect forgets the calendar entries of the write log (0022) ([4451701](https://github.com/ManudotaORG/artist-mcp/commit/44517012450342d4fad43a971df72e86a3be2ac0))
* a read-only web view of the musician's tasks (0020) ([af8a47d](https://github.com/ManudotaORG/artist-mcp/commit/af8a47d82ddaa4ea2ca1583c62751c45c6ced64d))
* **mcp:** a task row's cells by header, for the Zeitplan (0021) ([7d1ba9f](https://github.com/ManudotaORG/artist-mcp/commit/7d1ba9fb43b055120ec93c59229d6bc45c4624f6))
* **mcp:** a tick never leaves its Status cell behind; Frist only unattended (0018 step 4) ([9903d53](https://github.com/ManudotaORG/artist-mcp/commit/9903d5386c18078ca2686b9fe3daeb089ac5b582))
* **mcp:** add a task row to a table, built by the server (0017) ([2e23e34](https://github.com/ManudotaORG/artist-mcp/commit/2e23e34efc7313277469cc8850c3eefd09f1596f))
* **mcp:** change one task row, built by the server (0018 step 2) ([ba87452](https://github.com/ManudotaORG/artist-mcp/commit/ba874523c47e752f8e7ed4f26645b93912a4549a))
* **mcp:** commit a task row change in one call (0018) ([685b680](https://github.com/ManudotaORG/artist-mcp/commit/685b680d304e7acec03738e7e088293f09bca1aa))
* **mcp:** commit an append to a OneNote page in one call ([8ddc95f](https://github.com/ManudotaORG/artist-mcp/commit/8ddc95fcf39a97624a5dc838e68d10e0485286ff))
* **mcp:** count a delegated task as done, with who has it ([710f710](https://github.com/ManudotaORG/artist-mcp/commit/710f7104f5f9a774bcffa6cdde612b97664c9567))
* **mcp:** export the CL Aufgaben parser as @manudota/artist-mcp/tasks ([f7f108b](https://github.com/ManudotaORG/artist-mcp/commit/f7f108b2964d5b12b910c0096acd70d0387a1502))
* **mcp:** list only a named notebook's sections (0016) ([7d26d51](https://github.com/ManudotaORG/artist-mcp/commit/7d26d519c3754c5cca15f2750a7d85d36b90d4b1))
* **mcp:** mark an open task its own row calls done or handed on ([6fbca94](https://github.com/ManudotaORG/artist-mcp/commit/6fbca947e17b3f63bb5e882f555922b1f752e719))
* **mcp:** narrow the section walk by since, before pages are listed ([27827c5](https://github.com/ManudotaORG/artist-mcp/commit/27827c51ffea1bf52ab0016ff62e6a0533778779))
* **mcp:** pace OneNote requests per user under the per-minute limit ([0f371b5](https://github.com/ManudotaORG/artist-mcp/commit/0f371b5f66dbc5d08ba9e3a8a7c37c1c20140b8a))
* **mcp:** read a notebook's tasks from its CL Aufgaben pages ([0130eec](https://github.com/ManudotaORG/artist-mcp/commit/0130eec25d8d8355290e6f4144cdd0ee2df68994))
* **mcp:** read a whole Gmail thread with read_thread ([8873cb0](https://github.com/ManudotaORG/artist-mcp/commit/8873cb0ca73c2c3930776205186b68b8c2e91637))
* **mcp:** record a write before it happens (0018 step 1) ([bc1a339](https://github.com/ManudotaORG/artist-mcp/commit/bc1a3393107f040821b86e72a45e6efb3c8b320e))
* **mcp:** share the CL Aufgaben page rule and carry page links ([54d01b5](https://github.com/ManudotaORG/artist-mcp/commit/54d01b5628a098ea9033c1013272d7b35c23a654))
* **mcp:** undo a write this tool made to a page (0018 step 3) ([10b7334](https://github.com/ManudotaORG/artist-mcp/commit/10b733453dc4d6a31ee4819d76122e700f6ccf2b))
* **task-view:** tick a task done from the task view (0023) ([f27c76b](https://github.com/ManudotaORG/artist-mcp/commit/f27c76b533438676b1762a046cf7538c19235f34))


### Bug Fixes

* **deps:** unpdf 2 ([4cbc491](https://github.com/ManudotaORG/artist-mcp/commit/4cbc491f45e2b634a7e391c3d615170ed6acd730))
* **deps:** update every dependency within its major, Next to 16.4.6 ([e63933e](https://github.com/ManudotaORG/artist-mcp/commit/e63933e548e3eb83f2e858b777cfe8a6c5ca372a))
* **deps:** zod 4, past its memory-exhaustion advisory ([45e3a62](https://github.com/ManudotaORG/artist-mcp/commit/45e3a62a6180f04a049d2278b469234536afaee5))
* **mcp:** bound map_notes requests in flight by its deadline ([8c60585](https://github.com/ManudotaORG/artist-mcp/commit/8c6058513d04c1e21c11858039a31585e8f99a93))
* **mcp:** derive the notebook key from one listing on both paths ([994de37](https://github.com/ManudotaORG/artist-mcp/commit/994de37a7ef3a062a47e0bd710ef7e27073b64d5))
* **mcp:** retry a Google 403 rate limit like a 429 ([fc8f573](https://github.com/ManudotaORG/artist-mcp/commit/fc8f57300125e6b44c9d03d7db6702334f0fd742))
* **mcp:** say a section name is not a section_id, and what to pass ([6076d9d](https://github.com/ManudotaORG/artist-mcp/commit/6076d9d40e07c74b9ac2c58e97c6f9710d093be4))
* **mcp:** say what an install can still do to a page it created ([71050e1](https://github.com/ManudotaORG/artist-mcp/commit/71050e1bf24b6bbeb3907b8cbe744c05ee0dfad2))
* **mcp:** say what undoes a write, in the pack and in the results ([01af090](https://github.com/ManudotaORG/artist-mcp/commit/01af0906cf4f1401b98a852c2ba7d4afd75f9706))
* **mcp:** send a mail search whole, or refuse it ([d643a38](https://github.com/ManudotaORG/artist-mcp/commit/d643a38ea45a29e1be2697cdf0d0df0e83e8490e))
* **mcp:** the Orchestrator defers OneNote writes to policy:patch ([e0d6bae](https://github.com/ManudotaORG/artist-mcp/commit/e0d6bae4ab463726fda774a114d246d503acbdad))
* **task-view:** show a tick that landed as done when OneNote's response is lost ([0df20a7](https://github.com/ManudotaORG/artist-mcp/commit/0df20a7fda8e841a6d5eac74f1d8de2a94d70352))
* **web:** bound hosted reads and log where a request's time goes ([4a0283d](https://github.com/ManudotaORG/artist-mcp/commit/4a0283d45a34de69bd6ec43fd7fad7e56b44efed))


### Build System

* require Node 22 or newer, and test the floor in CI ([d94d4f7](https://github.com/ManudotaORG/artist-mcp/commit/d94d4f7ccad2b4734b3721573e76a78a0b06ece2))
* require Node 24 or newer ([7a1d9ee](https://github.com/ManudotaORG/artist-mcp/commit/7a1d9ee39b34baf8dd792a0039bfba4aa03fdfcd))

## [3.0.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.4.0...artist-mcp-v3.0.0) (2026-10-03)


### ⚠ BREAKING CHANGES

* **mcp:** preview_calendar_event, preview_calendar_reschedule, preview_calendar_delete and preview_onenote_page no longer exist, and the four committing tools no longer take confirmation_token. Clients holding a cached tool list must refresh it.

### Features

* **mcp:** commit reversible writes in one call ([2ae611f](https://github.com/ManudotaORG/artist-mcp/commit/2ae611f357483b12f05ed82c95b270b7b16c2634))
* **mcp:** create a OneNote section ([f08aa27](https://github.com/ManudotaORG/artist-mcp/commit/f08aa277ff33c2e191999d6e93c4e944c4bda8c0))
* **mcp:** create a OneNote section ([a5b8983](https://github.com/ManudotaORG/artist-mcp/commit/a5b898303ae26aeaaf19dde063d952b69628bea5))
* **mcp:** create a OneNote section ([e7107c6](https://github.com/ManudotaORG/artist-mcp/commit/e7107c6dd812f97ebfc13066e503ff7ac70e4014))
* **mcp:** discover an organised notebook by section, keep the map for intake ([f7bda50](https://github.com/ManudotaORG/artist-mcp/commit/f7bda505cba601b8bd02b5a52df534654f5c38ba))
* **mcp:** discover an organised notebook by section, keep the map for intake ([cc1e254](https://github.com/ManudotaORG/artist-mcp/commit/cc1e254f0f2e58f2b1ed79f45ebf11a61c1e4c76))
* **mcp:** discover an organised notebook by section, keep the map for intake ([8d38b4c](https://github.com/ManudotaORG/artist-mcp/commit/8d38b4c61624bd681d279c1f91975ff0b6429d50))
* **mcp:** discover an organised notebook by section, keep the map for intake ([c4ed61f](https://github.com/ManudotaORG/artist-mcp/commit/c4ed61fa1cc030eba6ef93cc3e0a0d55b8d20b96))
* **mcp:** edit and delete any calendar event, and event colours ([7437c04](https://github.com/ManudotaORG/artist-mcp/commit/7437c04fd9a7b0200917e1977d1f7a6b6ab39d03))
* **mcp:** edit and delete any calendar event, and event colours ([e9d6e47](https://github.com/ManudotaORG/artist-mcp/commit/e9d6e474be3722825fbbdef194024eef482a60d3))
* **mcp:** edit and delete any calendar event, and event colours ([bd6dc70](https://github.com/ManudotaORG/artist-mcp/commit/bd6dc70636cbf1896b6283b3e53c87980b0f5071))
* **mcp:** place Gmail attachment pictures on a new OneNote page ([43d1fa9](https://github.com/ManudotaORG/artist-mcp/commit/43d1fa9f0d3898e3f15da7cd364672be98a4c891))
* **mcp:** place Gmail attachment pictures on a new OneNote page ([c5a0c88](https://github.com/ManudotaORG/artist-mcp/commit/c5a0c880a4fdc7bb61a3a32ed6a3773272d45750))
* **mcp:** place Gmail attachment pictures on a new OneNote page ([a93d7a3](https://github.com/ManudotaORG/artist-mcp/commit/a93d7a3555f84ef97ef5253802ed57092cbee645))
* **mcp:** read Excel .xlsx attachments ([e1818f6](https://github.com/ManudotaORG/artist-mcp/commit/e1818f66cd576b59725db6eaf4e0206c074bb430))
* **mcp:** read Excel .xlsx attachments ([30abbee](https://github.com/ManudotaORG/artist-mcp/commit/30abbee72fdd7d403f6ee38d6ea32ef9cf7c0f36))
* **mcp:** read Excel .xlsx attachments ([f4a4403](https://github.com/ManudotaORG/artist-mcp/commit/f4a440344c7aaae4474f3503ad2bc3f8fa39753e))


### Bug Fixes

* **mcp:** ask for the notebook to be named only where it could be wrong ([7e089ac](https://github.com/ManudotaORG/artist-mcp/commit/7e089ac4c3b801ef13aff013d2d8a1f52b79ee79)), closes [#229](https://github.com/ManudotaORG/artist-mcp/issues/229)
* **mcp:** batch the notebook walk so map_notes fits the hosted limit ([0d6ea54](https://github.com/ManudotaORG/artist-mcp/commit/0d6ea548796f7a4b6bbb1735b42a953c5a03519a))
* **mcp:** batch the notebook walk so map_notes fits the hosted limit ([e010068](https://github.com/ManudotaORG/artist-mcp/commit/e0100686fcbba0169de0887d8a9658f48bcab6a8))
* **mcp:** batch the notebook walk so map_notes fits the hosted limit ([2260b2b](https://github.com/ManudotaORG/artist-mcp/commit/2260b2b73e68f29bc99b949727cb03fd7dad64fb))
* **mcp:** batch the notebook walk so map_notes fits the hosted limit ([829590a](https://github.com/ManudotaORG/artist-mcp/commit/829590a83e426c0d90a9439e4800d96f4fe70e43))
* **mcp:** make task tags part of writing a task table ([5afe994](https://github.com/ManudotaORG/artist-mcp/commit/5afe994a61c0548d33d6d51f82bd84e1fe3f0dd4)), closes [#193](https://github.com/ManudotaORG/artist-mcp/issues/193)
* **mcp:** offer only a project's CL Aufgaben page as the update target ([d193ac2](https://github.com/ManudotaORG/artist-mcp/commit/d193ac2ec4870b925508f2578ff07f6af5841033))
* **mcp:** offer only a project's CL Aufgaben page as the update target ([8a8b292](https://github.com/ManudotaORG/artist-mcp/commit/8a8b2925e12d48c309ce0674f9ad818c135efb53))
* **mcp:** offer only a project's CL Aufgaben page as the update target ([630bce7](https://github.com/ManudotaORG/artist-mcp/commit/630bce703360c2e077d0f496a54c6cc4399e1f64)), closes [#225](https://github.com/ManudotaORG/artist-mcp/issues/225)
* **mcp:** page the section listing with $skip, not nextLink ([b1aa56c](https://github.com/ManudotaORG/artist-mcp/commit/b1aa56c80a688a2f2f64cb1c709a9c3d4a7db6df))
* **mcp:** page the section listing with $skip, not nextLink ([755ce4a](https://github.com/ManudotaORG/artist-mcp/commit/755ce4a5a937210beda18157236bb1c3d0ed79a2))
* **mcp:** page the section listing with $skip, not nextLink ([252079b](https://github.com/ManudotaORG/artist-mcp/commit/252079b3ded565cce0fa79ef47c5417bd44f5b3b))
* **mcp:** read attachments by their contents when the label is generic ([69991d1](https://github.com/ManudotaORG/artist-mcp/commit/69991d1111b40211115b7b64292bebef6ae69d3c))
* **mcp:** read attachments by their contents when the label is generic ([05658d9](https://github.com/ManudotaORG/artist-mcp/commit/05658d9bf9eab3a6a94d82ab1bdf3de21d079726))
* **mcp:** read attachments by their contents when the label is generic ([0fcbda7](https://github.com/ManudotaORG/artist-mcp/commit/0fcbda73ba37c3c26d08deffd89b6c89e6c813ed))
* **mcp:** read every page of the section listing ([a00df98](https://github.com/ManudotaORG/artist-mcp/commit/a00df98e9ad3ec4a3812f75fc0b21551e51a7f95))
* **mcp:** read every page of the section listing ([d0dd633](https://github.com/ManudotaORG/artist-mcp/commit/d0dd63344273ea7e5479d8d5d011f443b0e8517d))
* **mcp:** read Google client config from production on staging builds ([25330d7](https://github.com/ManudotaORG/artist-mcp/commit/25330d7595286699984bb1eaad3bb94d540841fe))
* **mcp:** read Google client config from production on staging builds ([a561e73](https://github.com/ManudotaORG/artist-mcp/commit/a561e7332b47340d5b253cec562e55fc284539ac))
* **mcp:** read Google client config from production on staging builds ([772d936](https://github.com/ManudotaORG/artist-mcp/commit/772d93625ce344ac6c86fcd62d9b53d5892ab4bf))
* **mcp:** read Google client config from production on staging builds ([322b863](https://github.com/ManudotaORG/artist-mcp/commit/322b863a2062e4655a3f0ed420c0856def0db46d)), closes [#194](https://github.com/ManudotaORG/artist-mcp/issues/194)
* **mcp:** report facts, failures and contradictions, and nothing else unasked ([48869e2](https://github.com/ManudotaORG/artist-mcp/commit/48869e235002062fd169ccead64f5b9dead0e9cd))
* **mcp:** report facts, failures and contradictions, and nothing else unasked ([5a9409f](https://github.com/ManudotaORG/artist-mcp/commit/5a9409f6aea84aac859e78868a2db10a8ee7bb83))
* **mcp:** spend less of OneNote's hourly request budget ([9d710d0](https://github.com/ManudotaORG/artist-mcp/commit/9d710d00c238a1ce85023bbc34e5d47ff1098e24))
* **mcp:** spend less of OneNote's hourly request budget ([a16f43b](https://github.com/ManudotaORG/artist-mcp/commit/a16f43bc3bcb7f9fb5b0cc2c42c74e0155460cad))
* **mcp:** spend less of OneNote's hourly request budget ([82c41bd](https://github.com/ManudotaORG/artist-mcp/commit/82c41bd3ec6a196c41d4181cc4924070a49b2db4))
* **mcp:** spend less of OneNote's hourly request budget ([2d63e9c](https://github.com/ManudotaORG/artist-mcp/commit/2d63e9caa6a14414aeee3c30706726d326847e40))
* **mcp:** stop write and evidence tools narrating their results ([2ad618f](https://github.com/ManudotaORG/artist-mcp/commit/2ad618f2bcc4c4ff1e7a83bc39f4c04bf1de3e8f)), closes [#229](https://github.com/ManudotaORG/artist-mcp/issues/229)
* **mcp:** task tags are the record, and written with every task ([06debf8](https://github.com/ManudotaORG/artist-mcp/commit/06debf892d83a0b5e1d918cb3b33ec4bae83d8ec))
* **mcp:** task tags are the record, and written with every task ([dbcd344](https://github.com/ManudotaORG/artist-mcp/commit/dbcd34462224a255c7932707703ce8a2f973a538))
* **mcp:** task tags are the record, and written with every task ([ce42fdb](https://github.com/ManudotaORG/artist-mcp/commit/ce42fdb9291f640e36c44b0764d4d8cc2c084f01))
* **mcp:** trim what tool output tells the model to say ([4e3c2e8](https://github.com/ManudotaORG/artist-mcp/commit/4e3c2e84e20b56a2aea16160a3dc9c02382eb166)), closes [#229](https://github.com/ManudotaORG/artist-mcp/issues/229)

## [2.4.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.3.1...artist-mcp-v2.4.0) (2026-09-13)


### Features

* **mcp:** chat updates find their CL Aufgaben page ([f2498dd](https://github.com/ManudotaORG/artist-mcp/commit/f2498dd5651deab5e89be1c96207789aca8ccfb5))
* **mcp:** find a section across notebooks when none is named ([576c728](https://github.com/ManudotaORG/artist-mcp/commit/576c72800afdadd3dfb2148d8feb7404bda30b32)), closes [#193](https://github.com/ManudotaORG/artist-mcp/issues/193)
* **mcp:** name the CL Aufgaben page an update belongs on ([0fca280](https://github.com/ManudotaORG/artist-mcp/commit/0fca280e7d29adfa953fa048a4b5e4486f7f6fde)), closes [#193](https://github.com/ManudotaORG/artist-mcp/issues/193)
* **mcp:** narrow list_notes to one section ([e0d8e31](https://github.com/ManudotaORG/artist-mcp/commit/e0d8e31d5f4be251da7621a6ff814a9a0ccaebd0))
* **mcp:** narrow list_notes to one section ([9cdbdc4](https://github.com/ManudotaORG/artist-mcp/commit/9cdbdc4880417ec9f3eb35183d986e2bee944a34)), closes [#193](https://github.com/ManudotaORG/artist-mcp/issues/193)


### Bug Fixes

* **mcp:** let the grant rule record a dispute without settling it ([4d62526](https://github.com/ManudotaORG/artist-mcp/commit/4d62526ac3b75ad5ce968a8b087898778af3fab9)), closes [#193](https://github.com/ManudotaORG/artist-mcp/issues/193)

## [2.3.1](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.3.0...artist-mcp-v2.3.1) (2026-09-12)


### Bug Fixes

* **mcp:** keep each cell's own styling when a table is replaced ([a7e60f5](https://github.com/ManudotaORG/artist-mcp/commit/a7e60f5d3992d326f0878e787bfc0a5f2c7b57c6)), closes [#181](https://github.com/ManudotaORG/artist-mcp/issues/181)
* **mcp:** read a task tag OneNote moved onto a span ([6e0e7cc](https://github.com/ManudotaORG/artist-mcp/commit/6e0e7ccd7e4d9ec78506f4bde6f80e127dfd048c)), closes [#181](https://github.com/ManudotaORG/artist-mcp/issues/181)
* **mcp:** read task tags in tables, and keep each cell's own styling ([0472227](https://github.com/ManudotaORG/artist-mcp/commit/0472227a8e0650697b6f704b65db233205f8189b))
* **mcp:** read task tags in tables, and keep each cell's own styling ([abe1e0b](https://github.com/ManudotaORG/artist-mcp/commit/abe1e0b209353c364af21f1ebf22907074032fe0))

## [2.3.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.2.1...artist-mcp-v2.3.0) (2026-09-12)


### Features

* **mcp:** let hosted run only the custom pack, and stop refusing its writes ([246b611](https://github.com/ManudotaORG/artist-mcp/commit/246b61137dfb5a63680e052b323c12348848a66f))
* **mcp:** let hosted run only the custom pack, and stop refusing its writes ([30ad158](https://github.com/ManudotaORG/artist-mcp/commit/30ad158606b253c9691d9428b63b55f2ca3226ff))
* **mcp:** let hosted run only the custom pack, and stop refusing its writes ([a77b33c](https://github.com/ManudotaORG/artist-mcp/commit/a77b33c53d5aa5e42f2d42ef8190c5ad2ad83cd1)), closes [#181](https://github.com/ManudotaORG/artist-mcp/issues/181)
* **mcp:** return a partial survey at a deadline instead of timing out ([3cd184a](https://github.com/ManudotaORG/artist-mcp/commit/3cd184ab56fa20089212b3532382f357622d70d0))
* **mcp:** return a partial survey at a deadline instead of timing out ([68a0b0c](https://github.com/ManudotaORG/artist-mcp/commit/68a0b0caa511009a3fcb9907b75260e608f03dbe))
* **mcp:** return a partial survey at a deadline instead of timing out ([c4b33e9](https://github.com/ManudotaORG/artist-mcp/commit/c4b33e9c7f53e4ec0b4d555444c70091c0ea6e72)), closes [#170](https://github.com/ManudotaORG/artist-mcp/issues/170)
* **mcp:** write OneNote task tags, so a finished task can be ticked ([216b315](https://github.com/ManudotaORG/artist-mcp/commit/216b315326147c723fa40bd1c3802feb7c9b40cc))
* **mcp:** write OneNote task tags, so a finished task can be ticked ([16cc557](https://github.com/ManudotaORG/artist-mcp/commit/16cc55738f2459dd54cad7701dca845f84e14de1))
* **mcp:** write OneNote task tags, so a finished task can be ticked ([538c8f3](https://github.com/ManudotaORG/artist-mcp/commit/538c8f316f1ed8c8c141195bb62bd6e7cba18549)), closes [#181](https://github.com/ManudotaORG/artist-mcp/issues/181)


### Bug Fixes

* **mcp:** bound the provider fanout so a survey stops throttling itself ([189ec1e](https://github.com/ManudotaORG/artist-mcp/commit/189ec1e5dff12c382adc2a70a28ebd2f3fb87bbb))
* **mcp:** bound the provider fanout so a survey stops throttling itself ([122665e](https://github.com/ManudotaORG/artist-mcp/commit/122665ef993415cb5860fdbf42ccd245f3612a04))
* **mcp:** bound the provider fanout so a survey stops throttling itself ([c815b03](https://github.com/ManudotaORG/artist-mcp/commit/c815b037c3b796e9067d1d367dd825618ed883d7))
* **mcp:** log what a survey cost even when it fails ([8bf94e2](https://github.com/ManudotaORG/artist-mcp/commit/8bf94e223194d465359ab488828b7f4503b2b114))
* **mcp:** log what a survey cost even when it fails ([ba82c6d](https://github.com/ManudotaORG/artist-mcp/commit/ba82c6df2d44f7e1b1042ab33c3b4261e820e5b1))
* **mcp:** log what a survey cost even when it fails ([b9641bf](https://github.com/ManudotaORG/artist-mcp/commit/b9641bf0289b089e681cd3810d57196901a19efa)), closes [#170](https://github.com/ManudotaORG/artist-mcp/issues/170)
* **mcp:** prove a notebook choice with a key instead of process state ([358fcc7](https://github.com/ManudotaORG/artist-mcp/commit/358fcc7edfda17dbc1363fdd351802bef3e3496b))
* **mcp:** prove a notebook choice with a key instead of process state ([08dff61](https://github.com/ManudotaORG/artist-mcp/commit/08dff611efa771e2733363ba47fc3e4764aca182))
* **mcp:** prove a notebook choice with a key instead of process state ([5bee257](https://github.com/ManudotaORG/artist-mcp/commit/5bee257b9b5e95a2fa2848805ede2275d199a6c3)), closes [#175](https://github.com/ManudotaORG/artist-mcp/issues/175)


### Performance Improvements

* **mcp:** answer the notebook question without reading every page ([e393408](https://github.com/ManudotaORG/artist-mcp/commit/e393408549de341573ff9c135680cd172b016e16))
* **mcp:** answer the notebook question without reading every page ([67e3adc](https://github.com/ManudotaORG/artist-mcp/commit/67e3adcb58d03f7b19cdc0589e50d3345ef74d3b))
* **mcp:** answer the notebook question without reading every page ([15a3ec5](https://github.com/ManudotaORG/artist-mcp/commit/15a3ec5c0c7974c986eeeafb0b687a0e6b33f80d)), closes [#170](https://github.com/ManudotaORG/artist-mcp/issues/170)

## [2.2.1](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.2.0...artist-mcp-v2.2.1) (2026-09-02)


### Bug Fixes

* **mcp:** describe source_page once, and on every tool that takes it ([145ccbe](https://github.com/ManudotaORG/artist-mcp/commit/145ccbe2756faf9fd112b1136f6e5f3e05846a24))
* **mcp:** let an empty calendar search carry its own scope ([019c0d5](https://github.com/ManudotaORG/artist-mcp/commit/019c0d55847bde21ea1725a8ead1aaabb5a3f7f4))


### Performance Improvements

* **mcp:** bound the editable index read_note returns ([f4b787e](https://github.com/ManudotaORG/artist-mcp/commit/f4b787e2c0a75b6bb14c5e7c046789f8ede1fdc1))
* **mcp:** return element ids from read_note, not a discovery call ([06375cd](https://github.com/ManudotaORG/artist-mcp/commit/06375cd851aadf4fb72c483df3e51beded878f05))
* **mcp:** stop loading rules for tools an install does not have ([7bcdbb7](https://github.com/ManudotaORG/artist-mcp/commit/7bcdbb7b04092899d43e0d7ae136077a11d97f06))

## [2.2.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.1.0...artist-mcp-v2.2.0) (2026-09-02)


### Features

* **mcp:** batch a page's changes into one write, and index the rest ([562569d](https://github.com/ManudotaORG/artist-mcp/commit/562569de4d65db6dfd31830b093c6f97388abda9))
* **mcp:** replace a paragraph with markup, and anchor an insert on one ([282e7e6](https://github.com/ManudotaORG/artist-mcp/commit/282e7e600659556995094a758219698e7f9e1248))
* **mcp:** replace a whole table, and place a block beside one ([da88797](https://github.com/ManudotaORG/artist-mcp/commit/da887975a1aeba7d3e3fe00f0c5a52ea8d1ae902))
* **mcp:** table editing on release, for the local install ([bdb8a67](https://github.com/ManudotaORG/artist-mcp/commit/bdb8a6743a002e1a38a7c5c64a3fe30ac41e3c15))


### Bug Fixes

* **mcp:** carry a table's borders, which takes the attribute not the style ([7563944](https://github.com/ManudotaORG/artist-mcp/commit/7563944647114f3c06525eb981d28cb6f3b6f323))
* **mcp:** make the batch parameter reachable through the tool ([9374f18](https://github.com/ManudotaORG/artist-mcp/commit/9374f1804e9a7e6799d9ef86ef9a47b4bb48c526))
* **mcp:** stop truncating the preview of a table replace ([40f5a87](https://github.com/ManudotaORG/artist-mcp/commit/40f5a876c6d1ecc09aa76c3fff9333110ff00ad9))

## [2.1.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v2.0.0...artist-mcp-v2.1.0) (2026-08-31)


### Features

* **mcp:** add the onenote-edit grant and its scope ([c2a6ec1](https://github.com/ManudotaORG/artist-mcp/commit/c2a6ec1aedc097bb437d0a69f3f0f8e9e1bc5909)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** capture what a page edit would destroy, or refuse it ([19a1237](https://github.com/ManudotaORG/artist-mcp/commit/19a1237e6946b128ad8918e5172ad9139ad18bd1)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** preview and apply an edit to a page this tool wrote ([f51cb3d](https://github.com/ManudotaORG/artist-mcp/commit/f51cb3d5200e63f3b9def723c7817aecf47b6f5b)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** read ids and patch a page, with the page's own etag ([05675ca](https://github.com/ManudotaORG/artist-mcp/commit/05675cae268aaf64c49860dc3dbd3a98fa065814)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)


### Bug Fixes

* **mcp:** decode the entities OneNote hands back, not only the ones we write ([9b21f42](https://github.com/ManudotaORG/artist-mcp/commit/9b21f42e58bc31c5f0906ed571736c383d945ce1)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** let a replace preview ask which part, as its own text promises ([a05d4a2](https://github.com/ManudotaORG/artist-mcp/commit/a05d4a2a736387f9b51a8421b4c8515030f69c80)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** record what an edit wrote, not only that it wrote something ([9f366be](https://github.com/ManudotaORG/artist-mcp/commit/9f366bec98efcf3ef916ac7076ee5805c7263366)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **mcp:** stop telling a granted install that it cannot change a page ([fdb2dca](https://github.com/ManudotaORG/artist-mcp/commit/fdb2dcaf0185bd678e2ca4f4be21f1c3d6978161)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)

## [2.0.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.8.2...artist-mcp-v2.0.0) (2026-08-30)


### ⚠ BREAKING CHANGES

* name the mail attachment tools for their source

### Features

* expose page attachments as their own tools, gated on their own terms ([d406a64](https://github.com/ManudotaORG/artist-mcp/commit/d406a640e410e49b276a86779d45a0042f0fcad8)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)
* read a OneNote page's attachments, not only an email's ([f464f85](https://github.com/ManudotaORG/artist-mcp/commit/f464f851a9add5fbac630377e116e4e697a6a81e)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)
* read the attachments on a OneNote page, not only the ones in email ([bc00d30](https://github.com/ManudotaORG/artist-mcp/commit/bc00d305f82624af1c27e5b89ef52bc803494b1a))
* read what a OneNote page has attached to it ([6f5b9dd](https://github.com/ManudotaORG/artist-mcp/commit/6f5b9dde9122c83224d7331a93c15e779dc93ea3)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)
* say when a Google connection will lapse, and why it did ([7ae03dc](https://github.com/ManudotaORG/artist-mcp/commit/7ae03dc5fc3e137c8891d314112641831dbbc0bd)), closes [#94](https://github.com/ManudotaORG/artist-mcp/issues/94)


### Bug Fixes

* ask before mapping a mail attachment, as before reading one ([4500b82](https://github.com/ManudotaORG/artist-mcp/commit/4500b823e36ccf9f09bff738bcb50383e09f77b6)), closes [#139](https://github.com/ManudotaORG/artist-mcp/issues/139)
* three defects found reviewing the branch ([6a29a5c](https://github.com/ManudotaORG/artist-mcp/commit/6a29a5c268ff077fab8dc2f0655f6559d6a9e690)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)
* turn an embedded-object anchor into a space, not a stray glyph ([2a49475](https://github.com/ManudotaORG/artist-mcp/commit/2a494752efa2d40366a6f0631b3dd400cd6cb7ba)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)


### Code Refactoring

* name the mail attachment tools for their source ([521f8f7](https://github.com/ManudotaORG/artist-mcp/commit/521f8f78f16d9a0a3d79bb05c757f6b31306a786)), closes [#70](https://github.com/ManudotaORG/artist-mcp/issues/70)

## [1.8.2](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.8.1...artist-mcp-v1.8.2) (2026-08-30)


### Bug Fixes

* **agent-pack:** stop AGENTS.md asserting absolutes two grants make false ([4079ee7](https://github.com/ManudotaORG/artist-mcp/commit/4079ee7569d93d698156189a07641f8d7e785025)), closes [#135](https://github.com/ManudotaORG/artist-mcp/issues/135)
* **mcp:** gate map_notes too, and share one gate constant ([bb99a2d](https://github.com/ManudotaORG/artist-mcp/commit/bb99a2dbaabd607efd94178727c12379b4edb311)), closes [#99](https://github.com/ManudotaORG/artist-mcp/issues/99)
* **mcp:** open the note tools with the playbook gate ([96e51c0](https://github.com/ManudotaORG/artist-mcp/commit/96e51c0eb8a9e3e75dedadb089c21c4b4cdc8764)), closes [#99](https://github.com/ManudotaORG/artist-mcp/issues/99)

## [1.8.1](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.8.0...artist-mcp-v1.8.1) (2026-08-29)


### Bug Fixes

* **calendar:** preview every date an event would occupy ([34d1196](https://github.com/ManudotaORG/artist-mcp/commit/34d11964c5a42dc28969fd6ebf2f29fd73780e3c))
* **calendar:** preview every date an event would occupy ([5debbb7](https://github.com/ManudotaORG/artist-mcp/commit/5debbb7b654943daa98dcbf34506d85f60d45ec1))

## [1.8.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.7.0...artist-mcp-v1.8.0) (2026-08-28)


### Features

* add the OneNote page draft, preview and create path ([b3971a5](https://github.com/ManudotaORG/artist-mcp/commit/b3971a5dd5deb41a6a80b0d1ed7187f48c9eff75)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* add the onenote-create grant and its Notes.Create scope ([2a4d789](https://github.com/ManudotaORG/artist-mcp/commit/2a4d789c1a5d6ab35661fc801b87b7b8e6e187b6)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* **calendar:** reschedule an event as a confirmed create and delete ([57b72e7](https://github.com/ManudotaORG/artist-mcp/commit/57b72e77d15b8a7d8add2a9831b55b0a2ed916f8))
* OneNote page creation, where the provider keeps the boundary ([100a843](https://github.com/ManudotaORG/artist-mcp/commit/100a8432e3fb0e70e00828ce030b471d1f9e5b46))
* register the OneNote page tools behind the grant ([cac0610](https://github.com/ManudotaORG/artist-mcp/commit/cac06106ce28cde24005d9d53167424c80330139)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)


### Bug Fixes

* actually request the field the detector reads ([2a77e82](https://github.com/ManudotaORG/artist-mcp/commit/2a77e820e5a023666405af8561eb7524649135be)), closes [#122](https://github.com/ManudotaORG/artist-mcp/issues/122)
* answer "what changed" with sections when page dates cannot ([a71d755](https://github.com/ManudotaORG/artist-mcp/commit/a71d755fb9ebc4b4d2fc4a62d2b0ddec8a697f9f))
* answer "what changed" with sections when page dates cannot ([b1625f2](https://github.com/ManudotaORG/artist-mcp/commit/b1625f20acab99d652be6035e321a4396996c768)), closes [#122](https://github.com/ManudotaORG/artist-mcp/issues/122)
* print the section_id the create requires in the preview ([fec7e24](https://github.com/ManudotaORG/artist-mcp/commit/fec7e246e07058f501506a0d2b36981ed8be0313)), closes [#117](https://github.com/ManudotaORG/artist-mcp/issues/117)
* stop calling a OneNote page date a modified date ([369cc2b](https://github.com/ManudotaORG/artist-mcp/commit/369cc2b84576e807658dbb5565b307a0be7d9a42))
* stop calling a OneNote page date a modified date ([a463b4b](https://github.com/ManudotaORG/artist-mcp/commit/a463b4b6f6211a5f18ae51055034c3f010bdcbf7)), closes [#122](https://github.com/ManudotaORG/artist-mcp/issues/122)

## [1.7.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.6.0...artist-mcp-v1.7.0) (2026-08-27)


### Features

* **notes:** keep OneNote to-do tags readable as [x] and [ ] ([806a679](https://github.com/ManudotaORG/artist-mcp/commit/806a679592322971fd1e3b6afc449c7df8b5f95c))

## [1.6.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.5.2...artist-mcp-v1.6.0) (2026-08-25)


### Features

* **web:** ask consent for the writes this user opted into, and no more ([3da0347](https://github.com/ManudotaORG/artist-mcp/commit/3da034709340b857829b8ce1b958b4f4801a436c)), closes [#98](https://github.com/ManudotaORG/artist-mcp/issues/98)
* **web:** record hosted writes where someone can read them ([558b242](https://github.com/ManudotaORG/artist-mcp/commit/558b2428d5fa14430c163bd050fb96b9e79dd3c2)), closes [#98](https://github.com/ManudotaORG/artist-mcp/issues/98)

## [1.5.2](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.5.1...artist-mcp-v1.5.2) (2026-08-25)


### Bug Fixes

* **mcp:** refuse an empty date range, and ask the audit for a page id ([a581704](https://github.com/ManudotaORG/artist-mcp/commit/a5817044210a6301ca965421b64d88b72e4bad2e)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** write to the config a packaged Claude install actually reads ([570d863](https://github.com/ManudotaORG/artist-mcp/commit/570d8634dbc14880824c60db8d17ab10f7b5d27d))

## [1.5.1](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.5.0...artist-mcp-v1.5.1) (2026-08-25)


### Bug Fixes

* **mcp:** accept a space between capabilities, because Windows eats the comma ([c7e9e95](https://github.com/ManudotaORG/artist-mcp/commit/c7e9e95c2ef4d3f13e40c1ef36a8cdc85f2cbd11)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** open the browser without a shell, so the consent URL survives Windows ([d456897](https://github.com/ManudotaORG/artist-mcp/commit/d456897cc7de3de3f74994d69eed92dbc2642836)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)

## [1.5.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.4.0...artist-mcp-v1.5.0) (2026-08-25)


### Features

* **mcp:** ask Google which calendars exist, and guard the scope lists ([5a67685](https://github.com/ManudotaORG/artist-mcp/commit/5a67685addc5c0fa0e7cc8afc4e99b768fffbe09)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** create one calendar event, previewed and confirmed ([d3d0f87](https://github.com/ManudotaORG/artist-mcp/commit/d3d0f8746eb8f8c7c1852bfe1113079a4844fb90)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** delete an event, but only one this tool created ([d749254](https://github.com/ManudotaORG/artist-mcp/commit/d749254b021a1bb8ebdcb14ddbd27daf1716ce33)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** let an install be granted a write, and say so everywhere ([ed5f8d3](https://github.com/ManudotaORG/artist-mcp/commit/ed5f8d3206ae5dff926cf6a37590c27385694ec9)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** list the calendars, so an absence can mean something ([f9c68b1](https://github.com/ManudotaORG/artist-mcp/commit/f9c68b17ab7a5af8f3b7d360cd0c0681a3ef0904)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)


### Bug Fixes

* **mcp:** a date picked in chat does not settle a page that contradicts itself ([b376f1b](https://github.com/ManudotaORG/artist-mcp/commit/b376f1b1aa865500d248817da099e037835d1402)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** ask consent for the write, and stop refreshing with the wrong scope ([f9dffb7](https://github.com/ManudotaORG/artist-mcp/commit/f9dffb7561a1728fc5e75becff7e15dcec82bd57)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** read the deletion preview in the event's own zone, and name the bin ([4ed0c67](https://github.com/ManudotaORG/artist-mcp/commit/4ed0c6753ff703fd8e5648273aa607f80823b01a)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** record the write where the write happens ([dd17b22](https://github.com/ManudotaORG/artist-mcp/commit/dd17b22fcb20c7330384cba1617b7e77f482e412)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** say in the handshake what this install may change ([dcfde5e](https://github.com/ManudotaORG/artist-mcp/commit/dcfde5e70bc5c28c1fcfe4b751471e48c4c21c4e)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)
* **mcp:** say which grant is missing, not that the connection is old ([4fa42b8](https://github.com/ManudotaORG/artist-mcp/commit/4fa42b8931f7979b11748dbc535c16526ba46c5a)), closes [#85](https://github.com/ManudotaORG/artist-mcp/issues/85)

## [1.4.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.3.0...artist-mcp-v1.4.0) (2026-08-24)


### Features

* a hosted MCP over HTTPS, for clients that cannot spawn a process ([01b2fbb](https://github.com/ManudotaORG/artist-mcp/commit/01b2fbb91bb9385455e273dd9e5235eb903ec1c2)), closes [#55](https://github.com/ManudotaORG/artist-mcp/issues/55)
* a hosted MCP server, OAuth 2.1, and server-side token custody ([#55](https://github.com/ManudotaORG/artist-mcp/issues/55)) ([c1ad7eb](https://github.com/ManudotaORG/artist-mcp/commit/c1ad7ebdd0afaaa0750c351aa0a04286a819e5c9))
* **web:** resolve a user's provider token from server-side custody ([9381dfe](https://github.com/ManudotaORG/artist-mcp/commit/9381dfed253e490258aa2544a0e908ccb98f67a9)), closes [#55](https://github.com/ManudotaORG/artist-mcp/issues/55)


### Bug Fixes

* **mcp:** say which throttle it is, and how long it actually asked for ([a76d221](https://github.com/ManudotaORG/artist-mcp/commit/a76d221e5ff9a724df62fa0de35c46c08720d175)), closes [#91](https://github.com/ManudotaORG/artist-mcp/issues/91)
* **mcp:** wait as long as the provider asks, and no longer than is useful ([1b27af5](https://github.com/ManudotaORG/artist-mcp/commit/1b27af5fd3c31c28eefb80b55f5795a472eb3f87)), closes [#55](https://github.com/ManudotaORG/artist-mcp/issues/55)

## [1.3.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.2.0...artist-mcp-v1.3.0) (2026-08-16)


### Features

* **agent-pack:** hand the musician a paste-ready page patch ([ecd95ef](https://github.com/ManudotaORG/artist-mcp/commit/ecd95efaaaeb9f6bfd407ff8b5d83faf12d5371d))


### Bug Fixes

* **agent-pack:** let "not sure" settle a field, so the page is reachable ([ea2b803](https://github.com/ManudotaORG/artist-mcp/commit/ea2b803d4b8cccacb1f38188a847e8a1a201028d))
* **agent-pack:** stop AGENTS.md restating rules it cannot keep current ([b0364c7](https://github.com/ManudotaORG/artist-mcp/commit/b0364c725c1b22fd2548a5bf8d42ae48df27011f))
* **mcp:** announce the playbooks in the handshake, so they are in force ([46acdab](https://github.com/ManudotaORG/artist-mcp/commit/46acdab0d6e51e3e9ff212988dc7790be6aab064))

## [1.2.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.1.0...artist-mcp-v1.2.0) (2026-08-16)


### Features

* **agent-pack:** answer anyway, and say what the skipped work cost ([d88aec1](https://github.com/ManudotaORG/artist-mcp/commit/d88aec139e02835a7ab907487f1b8064a9af8a79))
* **agent-pack:** answer the question, and keep the machinery out of it ([f09b57d](https://github.com/ManudotaORG/artist-mcp/commit/f09b57da0667a22bb6129c0aeb7e854f4abca926))
* **agent-pack:** ask when the answer changes the work, otherwise decide ([2c7def2](https://github.com/ManudotaORG/artist-mcp/commit/2c7def2628b3b2d5961865628e0d7b3a7b1e3227))
* **agent-pack:** reuse the artist's template, and stop guessing at empty pages ([59d894a](https://github.com/ManudotaORG/artist-mcp/commit/59d894a73cc108ac383aeab4fd3048aa6fe850ec))
* **agent-pack:** stamp every generated template with its version ([bed4b1d](https://github.com/ManudotaORG/artist-mcp/commit/bed4b1d154bf2fadbfdd838d8efd7400b3bba228))
* **agent-pack:** stop one event drifting across two pages ([3383f80](https://github.com/ManudotaORG/artist-mcp/commit/3383f8022cd2edf3331a62888e935d327086801c)), closes [#65](https://github.com/ManudotaORG/artist-mcp/issues/65)
* **agent-pack:** tell a copied page from a duplicated one ([7bb4169](https://github.com/ManudotaORG/artist-mcp/commit/7bb41698b829a156143946e6ff7e260dc26936b5))
* **mcp:** cap and continue long note reads, as attachments already do ([296a3b2](https://github.com/ManudotaORG/artist-mcp/commit/296a3b28b885b60bf0b9f9d4f662c36c79c464cd)), closes [#67](https://github.com/ManudotaORG/artist-mcp/issues/67)
* **mcp:** let list_notes narrow by modified date and count ([216a7e7](https://github.com/ManudotaORG/artist-mcp/commit/216a7e769c936433fd919c316aa4f1236b6e7c2b)), closes [#66](https://github.com/ManudotaORG/artist-mcp/issues/66)
* **mcp:** make status verify the install, not only the connections ([4d2b464](https://github.com/ManudotaORG/artist-mcp/commit/4d2b46454b038bf5d2eebc35567d190a6600c7e4)), closes [#61](https://github.com/ManudotaORG/artist-mcp/issues/61)
* **mcp:** map a notebook from page previews before reading it ([339664e](https://github.com/ManudotaORG/artist-mcp/commit/339664e65161ad2be60614c48dc87af2ca4f7a74)), closes [#65](https://github.com/ManudotaORG/artist-mcp/issues/65)


### Bug Fixes

* **agent-pack:** a due list is an answer, so it may not settle a conflict ([205588b](https://github.com/ManudotaORG/artist-mcp/commit/205588b27f53b38e3434b4507afb9de926c535b4))
* **agent-pack:** a fact worked out is not a fact read, and a heading is a claim ([fd699c2](https://github.com/ManudotaORG/artist-mcp/commit/fd699c25aa866afa90b135c44d8fb46fff0ebad1))
* **agent-pack:** answer first, then offer the file — and never list formats ([a28c310](https://github.com/ManudotaORG/artist-mcp/commit/a28c3108d63a72c7238d3a8cd19bc8f60873a4f6))
* **agent-pack:** decide duplicates on identity, not on resemblance ([a933381](https://github.com/ManudotaORG/artist-mcp/commit/a933381a282af00c9ef8a14ce7e6e5f0856f8798)), closes [#65](https://github.com/ManudotaORG/artist-mcp/issues/65)
* **agent-pack:** look for templates when asked about them, not only for them ([2f7effb](https://github.com/ManudotaORG/artist-mcp/commit/2f7effb196060f15c01a4825d376e015c1484b46))
* **agent-pack:** put the evidence boundary where a user's session can see it ([9492e3a](https://github.com/ManudotaORG/artist-mcp/commit/9492e3a780408bf2fa551bbfad2bdd9ec38d47fb))
* **agent-pack:** stop answering and intake contradicting each other on files ([6428f31](https://github.com/ManudotaORG/artist-mcp/commit/6428f31799efe97975c1dba2f533af915682443e))
* **agent-pack:** stop the Janitor claiming cross-page work it cannot do ([1907045](https://github.com/ManudotaORG/artist-mcp/commit/19070457006c74ef399d1a681522b3e95ed9bfec)), closes [#72](https://github.com/ManudotaORG/artist-mcp/issues/72)
* **agent-pack:** templates keep the playbooks' set and the artist's shape ([8a4b6d7](https://github.com/ManudotaORG/artist-mcp/commit/8a4b6d7ce8eeac66a2aa655ab15b57330aa2064c))
* **mcp:** a guessed notebook is not a chosen one ([c7a57f7](https://github.com/ManudotaORG/artist-mcp/commit/c7a57f7f61155774c596783cea98912edc43493f))
* **mcp:** ask which notebook, rather than answering and disclaiming ([f4224ba](https://github.com/ManudotaORG/artist-mcp/commit/f4224ba69be3993c814badedb573db4f549d84bc))
* **mcp:** stop the Google tools inviting the search their policy forbids ([5b1b396](https://github.com/ManudotaORG/artist-mcp/commit/5b1b39618b7e1f74d7558ed01f3fc0ea5e2120fd))

## [1.1.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.0.1...artist-mcp-v1.1.0) (2026-08-14)


### Features

* **mcp:** install with a playbook directory of your own ([f30c93f](https://github.com/ManudotaORG/artist-mcp/commit/f30c93f306f5968388a513c1ff59ba557b630345))
* **mcp:** let a local pack use a visible artist/ directory ([cba4952](https://github.com/ManudotaORG/artist-mcp/commit/cba49521806b1236041d7a929f809164bfd85410))
* **mcp:** make editable playbooks one all-in install, not per file ([d8a6e43](https://github.com/ManudotaORG/artist-mcp/commit/d8a6e43571744a730fbb7b479f8190165674c248))
* **mcp:** name the file behind a playbook the user owns ([d3ef785](https://github.com/ManudotaORG/artist-mcp/commit/d3ef78561fbcdb64fc00efe6c8f2140cb9aa727a))
* **mcp:** read playbooks from a directory the user owns ([76589b1](https://github.com/ManudotaORG/artist-mcp/commit/76589b13b5dc34ce014265d66229dce9d6128acf))
* **mcp:** report which workflow files are in force ([13e198d](https://github.com/ManudotaORG/artist-mcp/commit/13e198d5d851a5073aefc5df022acb6871345064))


### Bug Fixes

* **mcp:** give a staging build its version in both places that carry one ([fac62f7](https://github.com/ManudotaORG/artist-mcp/commit/fac62f744fd1377393f0cf8d34fa4c232f685494))
* **mcp:** keep workflow packs out of the home directory ([b7396fd](https://github.com/ManudotaORG/artist-mcp/commit/b7396fd6a116dfe593e5d96820547f35980f8e04))
* **mcp:** refuse a playbook filed outside the three known directories ([618374b](https://github.com/ManudotaORG/artist-mcp/commit/618374bddcfafe64b9899d66db1c9de9666fcb50))
* **mcp:** report a playbook that cannot be read instead of summarising it ([428cfe0](https://github.com/ManudotaORG/artist-mcp/commit/428cfe015e6b1d38bc3aece977f6ece439444b8e))
* **mcp:** say "1 playbook" rather than "1 playbooks" ([ee8d333](https://github.com/ManudotaORG/artist-mcp/commit/ee8d3337945be42f090a9774bbf212f5721fc452))

## [1.0.1](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v1.0.0...artist-mcp-v1.0.1) (2026-08-14)


### Bug Fixes

* **mcp:** cache the Google client secret after fetching it ([94a9a5a](https://github.com/ManudotaORG/artist-mcp/commit/94a9a5a4f4c6dc953140c0a1fc75549df107673e))

## [1.0.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.8.0...artist-mcp-v1.0.0) (2026-08-14)


### ⚠ BREAKING CHANGES

* **mcp:** run operations on this machine instead of the edge function

### Features

* **mcp:** add connect, disconnect and status commands ([2ad73a3](https://github.com/ManudotaORG/artist-mcp/commit/2ad73a3cc4e8399d1d6a34f15edf77230c0b8455))
* **mcp:** port attachment reading into the package ([8f58fea](https://github.com/ManudotaORG/artist-mcp/commit/8f58feaaf70eb0a0a33f888668071c5bac9ffc78))
* **mcp:** port the Calendar operations into the package ([dee208b](https://github.com/ManudotaORG/artist-mcp/commit/dee208b91d7b032c049bd30aab90444491729fab))
* **mcp:** port the Gmail list and read operations ([29b7d99](https://github.com/ManudotaORG/artist-mcp/commit/29b7d990a70fbdf3dd93b8749ca4e0d6c7678fca))
* **mcp:** port the OneNote operations into the package ([d592822](https://github.com/ManudotaORG/artist-mcp/commit/d592822a0d76c868b341bef8fdc5b419d986eea1))
* **mcp:** run operations on this machine instead of the edge function ([29fda74](https://github.com/ManudotaORG/artist-mcp/commit/29fda74ebb4b78d690a3ff27a48b0f8fc185261c))
* **mcp:** sign in to providers from this machine ([9ebc80d](https://github.com/ManudotaORG/artist-mcp/commit/9ebc80dcc3f8b58fdd109e4fd025565ae84fd948))
* **mcp:** store provider tokens on this machine ([2bca81e](https://github.com/ManudotaORG/artist-mcp/commit/2bca81eeb890cf726178c0708e19e044dc82a24d))
* serve Google's client secret instead of publishing it ([f9d8fb5](https://github.com/ManudotaORG/artist-mcp/commit/f9d8fb5a77b8a4583054e0bc0612566b558aaacb))

## [0.8.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.7.0...artist-mcp-v0.8.0) (2026-08-13)


### Features

* **mcp:** allow opt-in Gmail and Calendar evidence in the agent pack ([0dcb902](https://github.com/ManudotaORG/artist-mcp/commit/0dcb9028325523add7c7e8cf08b07ab255404c46))


### Bug Fixes

* **mcp:** register the dist-tag init was run from ([2f0a6fd](https://github.com/ManudotaORG/artist-mcp/commit/2f0a6fdd053fd03a61034250455f5a82e059044c))
* **mcp:** register the dist-tag init was run from ([13e0e2c](https://github.com/ManudotaORG/artist-mcp/commit/13e0e2c1c9fd67f2add96839e50ab00816cd4ea6))

## [0.7.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.6.0...artist-mcp-v0.7.0) (2026-08-13)


### Features

* **graph:** map a PDF so pages can be chosen instead of walked ([46d2ee9](https://github.com/ManudotaORG/artist-mcp/commit/46d2ee991147e766e6ba009f8e981efe604f59b6))
* **graph:** map a PDF so pages can be chosen instead of walked ([274a7ed](https://github.com/ManudotaORG/artist-mcp/commit/274a7ed90ce067482b6bd8dc212db9e14d999426)), closes [#26](https://github.com/ManudotaORG/artist-mcp/issues/26)
* **graph:** read image and Word attachments, and decline formats by name ([91089bf](https://github.com/ManudotaORG/artist-mcp/commit/91089bf2d213a7dbf2a1cf12946bf2255cb267ed))
* **graph:** read Word .docx attachments ([333d8b1](https://github.com/ManudotaORG/artist-mcp/commit/333d8b171adbec8b344861c1eecd315f611de54b)), closes [#34](https://github.com/ManudotaORG/artist-mcp/issues/34)
* **graph:** show image attachments, and decline formats by name ([b035f63](https://github.com/ManudotaORG/artist-mcp/commit/b035f639f27d48c47eedae00337380d180ab88ad)), closes [#34](https://github.com/ManudotaORG/artist-mcp/issues/34)

## [0.6.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.5.0...artist-mcp-v0.6.0) (2026-08-13)


### Features

* **graph:** decline to walk a scan too large to read, and read windows ([a909280](https://github.com/ManudotaORG/artist-mcp/commit/a909280d0ebd4beb730678f42118087c0dcd29aa)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **graph:** list email attachments without reading them ([db708ee](https://github.com/ManudotaORG/artist-mcp/commit/db708eecdbf6496c0f54e4cb07394943fe36cdda)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **graph:** read a long document or a scan in page ranges ([b95d4f9](https://github.com/ManudotaORG/artist-mcp/commit/b95d4f9fc4a677efe8309d7e32e8b2ddf142e749)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **graph:** read email attachments as supporting evidence ([ca65952](https://github.com/ManudotaORG/artist-mcp/commit/ca659522887892f3c3b9bfd9ca8e1080e98e204b))
* **graph:** read Google Calendar as supporting evidence ([7aa0795](https://github.com/ManudotaORG/artist-mcp/commit/7aa0795a72aa11f27c9e64b5ea1465a9ab05ad51))
* **graph:** read long attachments and scans in page ranges ([0e37f96](https://github.com/ManudotaORG/artist-mcp/commit/0e37f96be6b4e9d351f858e5159980425d89270e))
* **graph:** read PDF attachments, naming the pages it cannot read ([7e8080d](https://github.com/ManudotaORG/artist-mcp/commit/7e8080d741e2c4f62631535e96fe56834217bcd3)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **graph:** return the diagrams a rider's text cannot describe ([b59a8f2](https://github.com/ManudotaORG/artist-mcp/commit/b59a8f2d851f5b2d4098342355eebd0881e8c48c)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **mcp:** expose list_emails and read_email ([fd2195f](https://github.com/ManudotaORG/artist-mcp/commit/fd2195fb3d861ad6bc3e09033d4bcb349b541272))


### Bug Fixes

* **graph:** key attachments on MIME position, not Gmail's id ([2b330fe](https://github.com/ManudotaORG/artist-mcp/commit/2b330feea297cc4ba9e4854d68b00cf3042f6efe)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)
* **graph:** stop one recurring series filling the event page ([d8a3321](https://github.com/ManudotaORG/artist-mcp/commit/d8a3321ad4d19e253df10238152f4e885e463f07))
* say which connection failure this is, and stop overwriting the answer ([79f5e9c](https://github.com/ManudotaORG/artist-mcp/commit/79f5e9c3fbc82e7ebd8d4404c061563062cc25f7))
* say which connection failure this is, and stop overwriting the answer ([ade9ff3](https://github.com/ManudotaORG/artist-mcp/commit/ade9ff3f1e41a125ce24939fba6f7f5dfbdaac1e)), closes [#19](https://github.com/ManudotaORG/artist-mcp/issues/19)

## [0.5.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.4.0...artist-mcp-v0.5.0) (2026-08-12)


### Features

* **agent-pack:** define the intake phase ([7353672](https://github.com/ManudotaORG/artist-mcp/commit/7353672012d670b0ffa31977faebdeefa0a97df2))
* **agent-pack:** hand templates over as one file each ([9dc7999](https://github.com/ManudotaORG/artist-mcp/commit/9dc799939af1cd7e203344e125b6638fe79320a5))
* **mcp:** make list_notes ask which notebook instead of dumping all ([bbb5ebb](https://github.com/ManudotaORG/artist-mcp/commit/bbb5ebb0be78e40291aa464ffb35429955b4e7ae))
* **mcp:** put the intake policy in force without loading it ([d5c8aa7](https://github.com/ManudotaORG/artist-mcp/commit/d5c8aa767731d60e951cd6a602bba5c99df1f152))
* **mcp:** return project-type playbooks in full when listing ([3ecd01a](https://github.com/ManudotaORG/artist-mcp/commit/3ecd01a38b811a0df364aff3c66882d583b6aab0))
* **mcp:** surface the notebook each page belongs to ([9442c86](https://github.com/ManudotaORG/artist-mcp/commit/9442c86dd386f83e4fdfd011015e6ce585cd6d3e))


### Bug Fixes

* **agent-pack:** an unresolved dependency is still a dependency ([36d8c05](https://github.com/ManudotaORG/artist-mcp/commit/36d8c05cace06fdd8c8fe17338e2582ebabc031c))
* **agent-pack:** build templates for the clipboard ([3a59d2e](https://github.com/ManudotaORG/artist-mcp/commit/3a59d2e46596ca83747d01fcbabb9a681b5b8dd0))
* **agent-pack:** refuse to classify a rehearsal on shape alone ([50e70c8](https://github.com/ManudotaORG/artist-mcp/commit/50e70c844a9fa580f5437e886e862696a304a4d8))
* **agent-pack:** templates must paste, so present them formatted ([d347187](https://github.com/ManudotaORG/artist-mcp/commit/d34718715d03fc3c2a55fa97ca895d236c0f69e1))
* isolate runtime environments ([0a9c66e](https://github.com/ManudotaORG/artist-mcp/commit/0a9c66ef69a0eef751787d2abe647d78a6c2d9a3))
* isolate runtime environments ([9219785](https://github.com/ManudotaORG/artist-mcp/commit/921978598f701a0f0616b6d8d9cf8e27967af5e4))

## [0.4.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.3.0...artist-mcp-v0.4.0) (2026-08-11)


### Features

* add Microsoft disconnect flow ([a1fe598](https://github.com/ManudotaORG/artist-mcp/commit/a1fe598f2bbc3a631573394346bcacc1e0e0f205))

## [0.3.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.2.0...artist-mcp-v0.3.0) (2026-08-11)


### Features

* add environment-specific install paths ([fe25b2b](https://github.com/ManudotaORG/artist-mcp/commit/fe25b2bbdadce8f2b6ac01e91f08a0c5062bf9d7))

## [0.2.0](https://github.com/ManudotaORG/artist-mcp/compare/artist-mcp-v0.1.0...artist-mcp-v0.2.0) (2026-08-11)


### Features

* document the one-item agent workflow ([4d21a47](https://github.com/ManudotaORG/artist-mcp/commit/4d21a474a04a16a137d2b755431394ab180d2e19))
* integrate artist workflows and deployment setup ([6e815d4](https://github.com/ManudotaORG/artist-mcp/commit/6e815d49ff380ad7837011562f0bb13da48aa327))


### Bug Fixes

* declare npm package repository ([315b229](https://github.com/ManudotaORG/artist-mcp/commit/315b2291e0f65c149305b94f8cf84fb4deb88ca4))
