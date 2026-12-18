# OpenMausBot-AndroidClient 課題・タスク一覧（Issue Backlog）

> **Note**: 本リポジトリはフォークであるため GitHub Issues 機能が無効化されています（Settings > Features > Issues で有効化可能）。以下に再構成にあたり洗い出した全課題・タスク・問題点を整理しています。

---

## Issue 1: [Architecture] リポジトリをPC版フォークからAndroidネイティブクライアント構成（Gradle + Kotlin + Jetpack Compose）へ再構成
- **現状の問題点**: 本リポジトリは `milind-soni/OpenMausBot`（PC版 Electron / React / Node.js モノレポ）のフォークのままであり、Androidビルド構成が存在しない。
- **やるべきこと**:
  - `:core`（Kotlin/JVM 通信・状態管理・フェイルオーバー）と `:app`（Jetpack Compose UI・Android固有機能）の Gradle マルチモジュール構成をルートに導入する。
  - `gradle/libs.versions.toml`, `settings.gradle.kts`, `build.gradle.kts`, `AndroidManifest.xml` を整備する。
- **課題**: PC版プロトコル仕様参照（`docs/`, `DESIGN.md`, `shared/`）を保持しつつ、Android Studio / Gradle でそのまま開ける構成を保つこと。

---

## Issue 2: [Auth / Pairing] Androidスマホ向けログイン・ペアリング機能とマルチ経路接続の導入（openmausbot-android準拠）
- **参考リポジトリ**: `karthi-98/openmausbot-android`
- **やるべきこと**:
  - QRコードスキャンによるPCペアリング（CameraX + ML Kit Barcode Scanning）。
  - ディープリンク（`openmausbot://pair?...`）受け取り（`PairingLinkActivity`）および手動URL/コード入力。
  - `KeystoreTokenStore`（Android Keystore AES-256-GCM 暗号化）によるトークン保護と `DataStoreConnectionStore` による接続設定永続化。
  - LAN直結（mDNS `NsdDiscovery` `_openmausbot._tcp.`）・Tailscale・暗号化リレー間の自動フェイルオーバー（`Endpoint`, `ConnectionRegistry`, `Failover`）。
- **問題点・課題**:
  - Android 13+ でのカメラ権限・ローカルネットワークアクセス権限の適切なハンドリング。
  - PCスリープやIP変更時の自動再探索・再認証フロー。

---

## Issue 3: [Design System] Grok Bot公式アプリ風ダークUIと既存DESIGN.mdの統合デザインシステム構築
- **やるべきこと**:
  - `openmausbot-android` のニュートラルダークパレット（`#141414` ページ / `#1E1E1E` シート / `#212121` ボットバブル / `#2C2C2E` ピル・カード / `#3D3D42` ボタン / `#95959B` サブテキスト / `#116DD2` 未読 / `#009957` ブランドグリーン）と既存 `DESIGN.md` のマスコット表現を統合。
  - `enableEdgeToEdge()`、フローティング丸ボタン（`43dp`）、ピル型コンポーザー、`18dp` カード、高速モーション（`100ms`/`80ms`/`230ms`）の実装。
- **問題点・課題**:
  - PC版の横広2ペイン構造を、スマホ片手操作に適した単一カラム＋ボトムシート構造へ再設計すること。
  - 日本語IME入力や長文コードブロック表示時のレイアウト崩れ防止。

---

## Issue 4: [Core / Sync] 内部通信システム（SSEストリーミング・送信キュー・通知・常時接続サービス）の実装
- **やるべきこと**:
  - OkHttp + OkHttp-SSE によるリアルタイムイベント受信と REST API クライアント（`MausClient` / `ServerTransport` / `SseClient`）。
  - `MausStore` によるボット一覧・スレッド・メッセージ・オフライン送信キュー管理。
  - `AlwaysOnConnectionService`（Foreground Service）および `LocalNotificationPoster` による返信・承認リクエスト通知とタップ遷移。
- **問題点・課題**:
  - Android 14/15 の Foreground Service Type 制限および Doze モード下での再接続安定性。

---

## Issue 5: [Features] PC版MausBot全機能のAndroid最適化実装（チャット・承認・音声・PC操作・ルーチン・連携アプリ）
- **やるべきこと**:
  - **ホーム/ロスター**: Chief of Staff ヒーロー、フォルダ展開、検索/未読フィルタ、新規ボット/グループ/セクション作成。
  - **チャット**: ストリーミング表示、Markdown、承認カード（Approve / Always Allow / Deny）、質問カード、オフライン送信キュー。
  - **音声通話**: `CallScreen` によるハンズフリー音声通話 UI。
  - **PC/ブラウザ操作**: `ComputerScreen` による画面プレビュー・タッチ操作・リアルタイムIME送信・ワークスペースファイル閲覧。
  - **共有受信**: `ShareReceiveActivity` による他アプリからの画像・テキスト・ファイル共有。
  - **ルーチン・連携アプリ・設定**: `TasksRoutinesScreen`, `ConnectedAppsScreen`, `AttentionInbox`, `SettingsScreen`。
- **問題点・課題**:
  - モバイル画面でのPC画面操作（ズーム/パン/キーボード入力）の操作性確保。

---

## Issue 6: [CI/CD & Release] APK自動ビルド・署名・GitHub Releases公開パイプラインの構築
- **やるべきこと**:
  - `.github/workflows/android-ci.yml`（PR/Push時テスト & Debug APKビルド）。
  - `.github/workflows/android-release.yml`（タグ `v*` または手動実行での Release APK ビルド・署名・GitHub Release 公開）。
  - `docs/ANDROID_RELEASE.md` による署名鍵（GitHub Secrets）設定手順の整備。
- **問題点・課題**:
  - 署名鍵をリポジトリに含めない安全な Secrets 注入と、未設定時でもビルド検証可能なフォールバック設計。
