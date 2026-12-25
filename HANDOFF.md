# Neutral 勤怠管理（neutral_kintai）プロジェクト引き継ぎ

## 2026-12-25 退勤後の個人売上再反映

- 退勤時の即時反映に加え、Vercel Cron が5分ごとに `/api/cron/register-sales` を呼ぶ。月次確定と同じ `CRON_SECRET` を使用し、処理は分離している。新しい環境変数やDB移行は不要。
- 日本時間の当日・前日の勤務終了済みセッションを対象にする。二重実行を避けるため、退勤直後の1分は即時処理に任せる。2026-12-24以前は対象外。
- レジの施術売上と客数を担当者ごとに再集計する。店販・取消は除外し、担当変更前の人の売上や人数がゼロになった場合も反映する。金額や客数を加算せず、日別のC・D列のうち変わったセルだけを更新する。
- 変更前の値と予定値を `REGISTER_SHEET_PENDING`、再読込で一致した値を `REGISTER_SHEET_VERIFIED` として記録する。管理画面の再反映で照合した値も次回の基準にする。確認済みの売上・客数に変更がない場合はシートにアクセスしない。
- `REGISTER_SHEET_CHECK` は日ごとの初回と結果変化時に件数を記録する。failed は接続等の失敗で次回再試行する。blocked は数式・手修正との競合、対象日の重複、設定不備など。オーナーが「売上管理」内の「個人シートへ反映」で差分を確認する。前日より古い日の訂正も同画面で行う。
- 検証は `node --import tsx scripts/verify-register-resync.ts`、`node --import tsx scripts/verify-register-cron.ts`、`node --import tsx scripts/verify-sales-sheet-sync.ts`。

## 2026-12-21 個人売上シートへの退勤時同期

- 会計連携開始後の退勤打刻は、保存後にアプリと共通の集計で個人売上・客数を個人シートの日別C/D列へ書き出す。複数担当・店舗移動・桜台の移行期の手入力も共通ルールに従う。
- シートへの接続失敗で退勤打刻を失敗扱いにしない。同期失敗はキオスクへ表示する。
- オーナー専用 `/admin/sales/sheet-sync`（売上管理の「個人シートへ反映」）で、会計連携開始日以降の過去分を比較・補完できる。本日分は退勤済みだけを対象とする。
- 補完は差分だけを絶対値で書き込み、変更前の値を `SALES_SHEET_BACKFILL_STARTED` 監査ログへ保存する。書き込み後に再読込して一致を確認し `SALES_SHEET_BACKFILL_VERIFIED` を記録する。日別欄の数式は保護し、対象シート未設定や読み取りエラーは表示する。
- 検証: `node --import tsx scripts/verify-sales-sheet-sync.ts`。本番の補完完了状況は作業結果で別途確認する。

## 2026-12-21 給与ファイル作成の完全自動化（導入中）

- 実装・初回設定: `gas/payroll-automation/README.md`。本番反映と本人のGAS権限承認が終わるまでは運用開始済みと扱わない。
- 本番GASプロジェクト: https://script.google.com/home/projects/1kkblspHNwwo5kSLowKQ102EeimJ1EJTxXnsAdquLAdPu03pBzJAX3aS_/edit （コード・マニフェスト保存済み、本人の初回許可は未完了）。Vercel Productionの台帳ID Configは設定済み。
- 人のGoogle権限で動くGASが、締め期間終了後に給与ファイルを複製・初期化・共有し、既存ファイル内の非表示台帳へURLを記録する。
- 勤怠アプリは `GOOGLE_PAYROLL_REGISTRY_SPREADSHEET_ID` の台帳から期間に一致するREADY行を読み、URLを登録して9時JST以降に確定・連携する。失敗は毎時再試行。
- 年またぎのファイル名は `2026/12-2027/1 給与計算`、期間ラベルは `2026年12月-2027年1月`。
- ユーザー指定: 新規コピーの月別手入力（手当・歩合・交通費・欠勤控除等）は0へ戻す。既存の手動作成ファイルは初期化しない。前月原本へは書き込まない。
- 初期台帳/コピー元: `1yE3Fcu5ZBKfMvI7dv_6kwWFFgDPoXxh_KN1URzWTSOs`（2026/11-12）。既存の連携用SAはこのファイルに編集者共有済み。
- GoogleサービスアカウントはMy Drive内の新規ファイルを所有できないため、SAでDriveコピーする方式に戻さない。

最終更新: 2026-08-29

## このプロジェクトは何か
Neutral（美容室、桜台店・富士見台店・中村橋店の3店舗）向けの自社勤怠管理システム。
店舗タブレット打刻 → Neon DB（正本） → 月次確定 → 既存の GAS 給与システムへ連携、という流れ。
当初は「勤怠管理」単体だったが、現在は「従業員を軸にしたオーナーハブ」へ拡張中で、個人情報管理・売上管理も同じアプリに統合されている。

- リポジトリ: /Users/isekiakira/src/neutral_kintai
- 本番 URL: https://neutral-kintai.vercel.app
- スタック: Next.js 16 (App Router) / Neon PostgreSQL / Prisma / Vercel（自動デプロイ）
- パッケージ管理: npm（`package-lock.json`が正。pnpm関連ファイルが誤って生成されたことがあるが無関係なので見つけたら削除してよい）

## 起動方法
```bash
npm install
cp .env.example .env   # DATABASE_URL / SESSION_SECRET を設定
npm run db:push        # 初回: スキーマ反映
npm run db:seed        # 店舗・従業員の初期データ
npm run dev
```
http://localhost:3000

## 確定仕様（変更時は要相談）
| 項目 | 決定 |
|---|---|
| 休憩 | 1時間固定（自動控除） |
| 実働時間の丸め | 30分単位で切り捨て（0.5h刻み）。日次・月次・PL出力すべて統一 |
| 残業 | 1日8時間超過分。複数店舗をまたいだ日はその日の実働時間の店舗別割合で按分する（2026-07-04、PL出力に残業時間を追加した際に導入。詳細は後述） |
| 有給 | v1は記録のみ（GAS連携は未着手、将来拡張可） |
| 締め | 21日〜翌20日（給与サイクル） |
| PL(損益計算書)用の集計期間 | カレンダー月（1日〜末日）。給与の締め日とは別物（2026-07-04に整理、詳細は後述） |
| 既存データ移行 | 未決 |

## アーキテクチャ方針（合意済み）
- データの正本は最終的に Neon。
- スプレッドシートは移行期の帳票・バックアップ・他GAS連携（給与計算・遺言計算書等）の接続面として当面維持（完全廃止は見送り）。
- 新機能は可能な限りNeon正本で設計する（例: DailySales.sourceで由来を区別、監査ログを都度記録）。
- 将来検討: すべてNeon一元化、シートは閲覧・分析・出力用に同期するだけの立ち位置にする。

## 権限・ロール
- ロール: OWNER / MANAGER / EMPLOYEE
- 個人情報編集・売上編集・売上同期: オーナーのみ
- 店長の閲覧範囲: 日次勤怠・月次勤怠・PL出力・売上管理・ダッシュボードは全店舗分を閲覧可能（2026-07-04、宮岸店長が伊関の富士見台店勤務を見られない不具合の対応で拡大。`lib/admin/context.ts`の`employeeWhereForSession`/`storeWhereForSession`が全店舗を返す）
- 個人情報閲覧・編集（`/admin/employees/[id]`）、修正申請・有給の承認権限は従来どおりオーナー限定・店舗単位のまま

## ログイン（開発用シード）
| ユーザー | メール | パスワード | ロール |
|---|---|---|---|
| 清水 | shimizu@neutral.local | shimizu1234 | 店長（桜台） |
| 伊関 | iseki@neutral.local | iseki1234 | オーナー |

ローカルdevの氏名は給与シートの本名に更新済み（清水 愛・宮岸 葵・丸山 菜々・稲葉 有香・伊関 章・坂巻 菊世）。`prisma/seed.ts` の氏名は古いシード名のまま（既存上書き防止。seed の update は sortOrder のみ）。ログインは従来どおり iseki@neutral.local / shimizu@neutral.local。

## 本番ログイン
- オーナー: lionpero603@ybb.ne.jp
- 店長（宮岸）: miyagishi@neutral.local / Neutral2026!

## 画面一覧
| パス | 内容 |
|---|---|
| / | 画面ハブ |
| /kiosk | タブレット打刻（キオスク） |
| /admin | ダッシュボード（本日の出勤状況・直近の売上） |
| /admin/daily | 日次勤怠 |
| /admin/corrections | 修正申請・承認 |
| /admin/monthly | 月次勤怠・確定・GAS連携（勤務一覧に店舗列あり。同一店舗が休憩を挟んで連続する場合はバッジ1つに統合、実際の移動のみ矢印表示） |
| /admin/payroll | 給与計算サマリー・明細。選択した1人の PDF（印刷→PDFに保存） |
| /admin/sales | 売上管理（従業員別の締め期間売上一覧・編集） |
| /admin/paid-leave | 有給管理 |
| /admin/pl | PL用店舗別出力。「締め期間（21〜20日）」「暦月（損益計算書用、前月/翌月ナビゲーション付き）」の2タブ。稼働・残業・移動・合計の4列（2026-07-04に残業列・暦月タブを追加） |
| /admin/employees | 従業員管理・スタッフ詳細（個人情報、本日サマリー、売上編集） |
| /admin/employees/[id] | スタッフ詳細ハブ（オーナーのみ全項目閲覧可） |
| /admin/stores | 店舗管理 |
| /admin/audit | 監査ログ |

## データベース
Neon (PostgreSQL) + Prisma。スキーマ: prisma/schema.prisma
主要モデル: Store / Employee / User / TimeEntry / WorkSession / WorkSegment / BreakRecord / Correction / PaidLeave(Grant) / MonthlyClose / MonthlySummary / StoreSummary / PayrollEntry / AuditLog / DailySales

- Employeeにはプロフィール項目あり（すべてNULL許容）: nameKana, hireDate, birthDate, postalCode, address, phone, bloodType(enum), myNumber, employmentInsuranceNumber, smallBusinessMutualAid, gasSheetName, salesSpreadsheetId
- 在籍期間はhireDateから自動計算（lib/employee/tenure.ts）
- 個人情報変更の監査ログ（EMPLOYEE_PROFILE_UPDATED）は値そのものでなく「〇〇を変更」とだけ記録（住所・TEL等）
- StoreSummaryに`overtimeMinutes`列を追加済み（2026-07-04、本番Neonにもpush済み）。月次確定時のスナップショットにも残業時間を保存する

```bash
npm run db:generate
npm run db:push
npm run db:seed
npm run db:studio
```

## DB環境
| 環境 | 設定 | 状態（2026-07-04時点） |
|---|---|---|
| 本番 | .env / Vercel環境変数 | 正常（ep-summer-cell-aq07kxn3, DB名 neutral_kintai） |
| ローカルdev | .env.local | 正常（ep-damp-frost-aqajo5fx-pooler） |

```bash
npm run db:where:local   # 接続先確認
npm run db:push:local
npm run db:seed:local
npm run dev
```

本番スキーマ反映（スキーマ変更時のみ）:
```bash
npm run db:where    # 本番Neonであることを必ず確認
npm run db:push
```

## 売上管理まわり
- `Employee.salesSpreadsheetId` … 個人売上シートURL（1人1ファイル）。未設定だと「売上シートが未設定です」と表示される。/admin/employeesで登録。
- `DailySales` … employeeId, workDate, amount, customerCount, source（SHEET | KIOSK | ADMIN）
- サービスアカウント: kintai-sheets@neutral-ai.iam.gserviceaccount.com（編集者共有が必要）

### 売上データの優先順位（運用ルール）
| source | 意味 | 「売上を同期」時 | アプリ表示の正本 |
|---|---|---|---|
| SHEET | シート同期で取り込み | シートの値で上書きされる | 同期後はシートと一致 |
| KIOSK | キオスク入力 | 上書きされない | Neon（キオスク）優先 |
| ADMIN | 管理画面で修正 | 上書きされない | Neon（管理画面）優先 |

「同期」の意味: 個人売上シートに入力済みの値を、オーナーが「売上を同期」ボタンでNeonに取り込む操作。シートだけ直しても同期するまでダッシュボードには反映されない。

修正の使い分け: シートを直した→ダッシュボード「売上を同期」／アプリで直したい（過去日含む）→スタッフ詳細「締め期間の売上」or /admin/sales／当日→キオスク再入力。

### 「直近の売上」表示
ダッシュボード・スタッフ詳細ページ・売上管理の個人詳細ページ、いずれも当日データがまだなければ直近30日以内の最新データにフォールバックし、当日以外の場合は日付を小さく併記する（例: 「¥42,000（12客） 7/2」）。実装は `EmployeeSalesSnapshot`（lib/sales/queries.ts）の `latestAmount` / `latestCustomerCount` / `latestDateKey` を各ページが共通で使う形に統一されている。

## 給与計算・PL(損益計算書)まわり（2026-07-04に整理）
- **給与計算（個人の総勤務・残業時間、21〜20日締め）** → `/admin/monthly` の「従業員別月次勤怠」表に総勤務・所定内・残業・時給まで表示済み（`lib/admin/queries.ts`の`getMonthlySummaries`）。
- **給与金額（②サマリー / ③明細）** → `/admin/payroll`。GAS `calculateAndWrite` と同じ組み立て（時給×時間、残業単価、雇用保険0.5%、手入力の手当・歩合・交通費・欠勤）。所得税は令和8年分の電算機計算。確定時に `PayrollEntry` へスナップショット。明細 PDF は画面と同じ項目を `/admin/payroll/slip` で印刷する（欠勤減額は控除側。差引はサマリーの手取りと一致）。
- **損益計算書用（店舗ごとの人件費、カレンダー月）** → `/admin/pl` の「暦月」タブ。人ごとに時給が違うため、店舗×人ごとの稼働・残業時間を出している。
- `/admin/pl` にはもう1つ「締め期間（21〜20日）」タブがあり、こちらは給与サイクルと同じ期間の店舗別内訳（給与計算の参考・確認用）。
- 残業の店舗按分ロジック: 日次で8時間を超えた分を残業とし、複数店舗にまたがった日はその日の実働時間の店舗別割合で按分する（`lib/monthly/aggregate.ts`の`aggregateStoreSummaries`）。店舗別合計は必ず`/admin/monthly`の個人残業時間と一致するよう設計されている。
- カレンダー月の期間計算は`lib/monthly/period.ts`の`getCalendarMonthRange`/`shiftMonthKey`。

## 主要ファイル
```
prisma/schema.prisma
lib/admin/queries.ts                 … ダッシュボード・月次・日次・PLデータ取得の中心（getPlSummaries/getPlSummariesForRange等）
lib/admin/employee-profile.ts        … スタッフ詳細取得・個人情報更新
lib/admin/sales-service.ts           … 締め期間売上一覧・管理画面更新
lib/sales/queries.ts                 … ダッシュボード用の売上スナップショット取得（latestAmount等）
lib/sales/sync-from-sheet.ts         … シート → Neon
lib/sales/sync-to-sheet.ts           … Neon → シート（キオスク・管理画面）
lib/sales/kiosk-service.ts
lib/payroll/calculate.ts             … GAS互換の給与計算
lib/payroll/withholding-tax.ts       … 令和8年分 電算機計算
lib/payroll/queries.ts / service.ts  … 給与行取得・手入力・確定スナップショット
lib/payroll/slip.ts                  … 明細の支給合計・控除合計（欠勤を控除側）
app/admin/payroll/page.tsx           … 給与計算サマリー
app/admin/payroll/slip/page.tsx      … 1人分の明細PDF（印刷）
scripts/import-payroll-master.ts     … ローカル専用の従業員マスタ転記
lib/sheets/gas-export.ts             … 勤怠 → 給与シート
lib/time/compute-session.ts          … 実働時間計算・30分丸め（roundMinutesForPayroll）の本体
lib/time/constants.ts                … AUTO_BREAK_MINUTES / PAYROLL_ROUND_MINUTES / REGULAR_MINUTES_PER_DAY
lib/monthly/aggregate.ts             … 月次確定時のDB集計（MonthlySummary/StoreSummary保存用）。店舗別の残業按分ロジックもここ
lib/monthly/close.ts                 … 月次確定処理本体
lib/monthly/period.ts                … 締め期間(21-20)計算＋カレンダー月計算(getCalendarMonthRange/shiftMonthKey)
lib/pl/summary.ts                    … PL出力の店舗別合計・丸め（roundPlHours）
lib/pl/csv.ts                        … PL出力のCSVエクスポート（残業列あり）
app/admin/pl/page.tsx                … PL出力ページ（締め期間/暦月タブ切替）
app/admin/employees/[id]/page.tsx
components/admin/employee-detail-client.tsx
components/admin/employee-sales-editor.tsx
components/admin/monthly-summaries-table.tsx … 月次勤怠の勤務一覧（店舗バッジ列あり、連続同一店舗は統合済み）
components/layout/admin-shell.tsx    … サイドバーナビ定義
app/api/admin/employees/[id]/profile/route.ts
app/api/admin/employees/[id]/sales/route.ts
```

## パフォーマンスに関する既知の課題（解消済み）
- `/admin/daily`・`/admin/monthly`は従業員×日ごとに`buildEffectiveWorkSession`を逐次呼んでおり、店長視点（自店舗のみ）でも65秒、オーナー視点（全社員）で3.1分かかることが判明していた（2026-07-04）。
- `lib/time/sync-session.ts`に`buildEffectiveWorkSessionsBulk`を追加し、期間中の全従業員分を1回のDB問い合わせで取得してメモリ上で計算する方式に変更（`/admin/pl`の`aggregateStoreSummaries`と同じ手法）。`getDailyRecords`・`getMonthlySummaries`（`lib/admin/queries.ts`）、月次確定処理（`lib/monthly/close.ts`）、`aggregateEmployeeMonth`（`lib/monthly/aggregate.ts`）を統一・高速化し、65秒／3.1分→約3秒に改善（2026-07-04、新旧の計算結果を実データ49件で突き合わせ差異ゼロを確認済み）。
- 既知の軽微な制限: 従業員が店舗間を「移動中」のまさにその瞬間にページを開くと移動先バッジが一時的に欠けることがある（給与計算には影響なし）。

## Git / デプロイ
- 給与計算移植を main へ載せる。本番 Neon のスキーマは 2026-08-29 に反映済み。
- 店長のスコープ拡大（`/admin/daily`・`/admin/monthly`含む全画面で全店舗閲覧可）とパフォーマンス改善は完了・反映済み
- コミット・デプロイはユーザー明示依頼時のみ実行（この方針は継続）
- このプロジェクトでは `git status` / `git diff` を許可なしで実行できるよう `.claude/settings.local.json`（gitignore対象）を設定済み

## 給与計算移植（2026-08-29）
- 画面: `/admin/payroll`。ナビ「給与計算」。店長は閲覧のみ、黄色い手入力はオーナーのみ。
- 明細 PDF: `/admin/payroll/slip?periodId=&employeeId=&print=1`。ブラウザの印刷から PDF 保存。GAS と同じ支給・控除項目 + 欠勤減額（控除側）。
- 給与シート: https://docs.google.com/spreadsheets/d/1CIFz4RYf-RApdsn5xBHVeJkn1zsm--w8KTL0gbumTag
- 手入力: 宮岸 手当 21,000、丸山 交通費 11,270。ほか 0。
- 確認済み手取り: 矢島 267,938 / 清水 143,770 / 宮岸 298,181 / 丸山 161,153 / 稲葉 124,410 / 伊関 398,240 / 坂巻 82,410
- ローカル 7-8月: `cmtdl3mx00000bf4ow5trugqa`。デフォルトは未確定の 6-7月。
- 本番 Neon: スキーマ反映済み。既存7名のマスタを転記。坂巻は新規作成せず id `sakumaki`（中村橋）を更新。吉野内はシートに無いので金額未設定。
- 本番 7-8月: `cmrvjaopo000kjm043f341yom`（CLOSED、シート金額スナップショット）。現在期間は 8-9月（OPEN）。
- GAS 給与シート連携（export）は当面残す。seed で既存従業員を上書きしない

### 次にやること
- デプロイ後、本番 `/admin/payroll` で 7-8月の手取りを突合（矢島 267,938 ほか）
- 8-9月は未確定。黄色い欄（手当・歩合・交通費・欠勤）を入れれば都度計算される

### 直近の主要コミット（新しい順）
- `9bc90f2` HANDOFF.mdをリポジトリに追加する。
- `02eaf68` 日次勤怠・月次勤怠の店長スコープをPL・売上・ダッシュボードと同様に全店舗へ拡大する。
- `2b9725e` 店長がPL・売上・ダッシュボードを全店舗分閲覧できるようにし、日次勤怠・月次勤怠の従業員×日ごとの逐次DB問い合わせをバルク取得に変更して高速化する。
- `c050992` 月次勤怠の店舗バッジ重複表示を修正し、PL用出力に残業時間と暦月タブを追加する。
- `7a89d24` 月次勤怠の勤務一覧に店舗列（移動時は矢印付きバッジ）を追加し、PL出力の稼働・移動時間を30分単位切り捨てに統一する。
- `4fed1dc` ダッシュボードの未使用フィールド todaySales/todayCustomers を削除する。
- `2c6231f` スタッフ詳細ページの「今日の売上」を「直近の売上」に変更し、売上管理ページと同様のフォールバックに統一する。
- `92fda43` ダッシュボードの直近の売上日付表示から「時点」を削除し、日付のみにする。
- `ffd8c33` ダッシュボードの「今日の売上」を「直近の売上」に変更し、当日データがなければ前営業日以前の値にフォールバックする。
- `00073c8` 「月次集計」を「月次勤怠」に改称する。

## 未実装・次の候補（優先度は未確定、ユーザーと相談して決める）
- スタッフ詳細ハブ拡張: 月次勤務・有給・修正履歴を詳細ページに統合（導線のみ現状）
- ダッシュボード「今日誕生日」表示（birthDate活用、未着手）
- 個人情報Phase 2: マイナンバー等の暗号化・アクセス強化（未検討）
- 売上・シート整理（将来）: キオスク即時シート書き戻し停止＋Neon→シート一括エクスポート、定期自動同期（Vercel Cron等）
- サイドバーの並び順変更（日次勤怠・月次勤怠を隣接させる案、検討したが見送り）
- `lib/paid-leave/balance.ts` の残日数計算は0.1日単位で四捨五入（PL出力とは別の意図的な仕様と思われるが、要確認であれば見直し候補）

## 実装時の注意
- AGENTS.md: 「Next.js 16はtraining dataと異なる可能性があるので node_modules/next/dist/docs/ を参照」という指示がある。これは実在するNext.js公式同梱ドキュメント（AIエージェント向けヒント埋め込み）で、悪意あるものではない（安全確認済み）。
- 既存の命名・パターンに合わせる（過剰抽象化しない）
- 図解・HTML保存先: /Users/isekiakira/.cursor/projects/Users-isekiakira/assets/
- 未追跡ファイルが紛れ込むことがある（例: 誤保存のスクリーンショット、pnpm系ファイル）。プロジェクトの成果物と無関係なら削除して問題ない。
- 金額計算・DBスキーマに関わる変更をローカル検証する際は、ブラウザ操作より「curlでログイン→ページ取得→grep/pythonで中身確認」の方が確実で速い。ページ表示に想定外の時間がかかっていないかも`npm run dev`のログ（レスポンスタイム）で確認する習慣をつけること（今回3分超のパフォーマンス問題をこの方法で発見した）。

## 開発フローの合意事項
- 一人開発でリモート確認なしにコミット・デプロイする運用は基本的に問題ない。ただし
  - **表示文言など低リスクな修正**: そのままコミット・デプロイでよい
  - **DBスキーマや金額計算ロジックに関わる変更**: pushする前にローカルで動作確認（`npm run dev`で該当画面を実際に開く）を挟む
- 作業の流れは「変更→`npx tsc --noEmit`で型チェック→説明→ユーザー承認→コミット→push」を徹底している。コミット・デプロイは毎回ユーザーの明示的な指示を待つ。
