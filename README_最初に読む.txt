占彩堂 本番化スターター
========================

今回準備したもの
- 価格を5段階に変更：300円 / 500円 / 980円 / 1,980円 / 2,980円（税込）
- Stripe Checkoutによるカード決済のサーバー側接続
- Stripe Webhookで決済完了を確認してから鑑定を生成
- OpenAI Responses APIで占い師別の鑑定文を生成
- Resendで鑑定結果をメール自動送信
- PostgreSQLでWebhookイベントの重複処理を防止
- APIキーをブラウザに置かず、サーバー環境変数で管理

まだ本番稼働していない理由
このプロジェクトには、あなた自身のアカウントで発行する秘密鍵・ドメイン・事業者情報が必要です。
鍵をチャットに貼らないでください。必ず各サービスの管理画面とホスティング側の環境変数に設定します。

必要なアカウント・設定
1. OpenAI API：APIキーを発行し、利用上限・支払い方法を設定
2. Stripe：事業者情報・本人確認・銀行口座等を登録し、審査と本番利用設定を完了
3. Resend：送信ドメインを登録し、DNSのSPF/DKIM等を認証してAPIキーを発行
4. PostgreSQL：本番DBを作成
5. Render等：GitHubリポジトリを接続し、Node.js Web Serviceとして公開
6. 独自ドメイン：取得後、ホスティングへ接続しHTTPSを有効化
7. 事業者情報：特定商取引法に基づく表記、プライバシーポリシー、利用規約、返金・キャンセル条件を実際の運用に合わせて完成

ローカル起動
- Node.js 20以上を用意
- このフォルダで npm install
- .env.example を .env にコピーして値を設定
- npm start
- ブラウザで http://localhost:3000 を開く

Stripe Webhook
- エンドポイントURL：https://あなたのドメイン/api/stripe-webhook
- イベント：checkout.session.completed
- 発行された署名シークレットを STRIPE_WEBHOOK_SECRET に設定
- 最初は必ずStripeテストモードで決済・Webhook・メールを確認する
- テスト完了後に本番キーへ切り替える

Renderの基本設定例
- Runtime：Node
- Build Command：npm install
- Start Command：npm start
- Environment：.env.exampleの各値を個別に登録
- DATABASE_URLには本番PostgreSQLの接続URLを設定

重要な公開前確認
- CONTACT_EMAILを実際の窓口に設定し、HTML内のCONTACT_EMAIL@example.comも差し替える
- 現在の特商法・プライバシーポリシーURLは仮のまま。公開前に必ず実ページへ差し替える
- サービス提供者名・住所・電話番号・販売条件等を正確に表示する
- 鑑定の納期、問い合わせ対応時間、返金・キャンセル条件を明示する
- メール到達テスト、決済失敗テスト、二重Webhookテスト、スマホ表示テストを行う
- 相談内容に不要な個人情報・機微情報を書かないよう案内する
- 300円/500円商品は手数料・API費用を差し引いた利益が小さい可能性がある。販売手数料を確認して価格を最終決定する

注意
これは本番接続のためのコード一式であり、アカウント開設・本人確認・ドメイン認証・公開作業は未完了です。
秘密鍵をHTMLやGitHubに書かないこと。公開前に開発者または運用担当者によるセキュリティ・法務確認を推奨します。
