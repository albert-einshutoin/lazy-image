# Contributing to lazy-image

Thank you for your interest in contributing to lazy-image!
This document explains how to participate in the project.

**[日本語版はこちら / Japanese version below](#contributing-to-lazy-image-日本語版)**

---

## Table of Contents

1. [Development Environment Setup](#development-environment-setup)
2. [How to Submit a PR](#how-to-submit-a-pr)
3. [Coding Standards](#coding-standards)
4. [Issue Reporting Guidelines](#issue-reporting-guidelines)
5. [Feature Acceptance Rules](#feature-acceptance-rules)

---

## Development Environment Setup

### Required Tools

- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.14.0 || >=23.5.0 for development
- **Rust**: >= 1.88
- The development Node.js range is the overlap of `engines.node` in `package.json` and in each direct devDependency recorded in `package-lock.json`; `node scripts/check-dev-instructions.cjs --node-version` checks your Node.js against those sources. The latest stable Rust is recommended.
- Write a toolchain version in the contributor docs only as one of the fixed lines above (or `- **<devDependency>**: <locked version>`); any other version text next to Node.js, Rust, npm or a devDependency, on the same line or on another line of the same block of non-blank lines, fails CI job `dev-instructions-sync`, which prints the expected line.
- **Cargo**: included with Rust
- **npm**: included with Node.js

### Setup Steps

```bash
# Clone the repository
git clone https://github.com/albert-einshutoin/lazy-image.git
cd lazy-image

# Install dependencies
npm install

# Build the native module
npm run build

# Run tests to verify your environment
npm test
```

### Test Commands

```bash
# Run all tests
npm test

# JavaScript tests only
npm run test:js

# Rust tests only
npm run test:rust

# Benchmark tests
npm run test:bench

# TypeScript type checking
npm run test:types

# NAPI-boundary stress test
npm run test:stress:napi
```

`npm run test:stress:napi` exercises repeated Node -> NAPI -> Rust encode/write/batch paths. In CI, the `Memory Leak Detection (ASan)` job runs this NAPI-boundary stress path so leak/sanitizer regressions are caught across the addon boundary.

---

## How to Submit a PR

### Branch Strategy (GitHub Flow)

1. **main branch**: Protected default branch and release source (do not push directly)
2. **feature/\*** branches: Short-lived branches for new feature work
3. **fix/\*** branches: Short-lived branches for bug fixes
4. **docs/\*** and **chore/\*** branches: Short-lived branches for documentation and maintenance

### PR Creation Workflow

```bash
# Get the latest from main
git checkout main
git pull --ff-only origin main

# Create a working branch (include issue number)
git checkout -b feature/123-add-new-feature

# Implement your changes

# Run tests
npm test

# Commit (Conventional Commits recommended)
git commit -m "feat: add new feature (#123)"

# Push and create PR
git push origin feature/123-add-new-feature
gh pr create --base main --title "feat: add new feature" --body "Closes #123"
```

### PR Checklist

Before creating a PR, please verify:

- [ ] All tests pass
- [ ] New features include corresponding tests
- [ ] Code follows the coding standards
- [ ] Documentation is updated as needed
- [ ] Feature Acceptance Rules are satisfied (for new features)

---

## Coding Standards

### Rust

- **Formatting**: Use `cargo fmt`
- **Linting**: No warnings from `cargo clippy`
- **Error handling**: Use structured errors with `thiserror`
- **Documentation**: Add doc comments for public APIs

```bash
# Format check
cargo fmt --check

# Lint check
cargo clippy -- -D warnings
```

### JavaScript/TypeScript

- **Style**: Follow existing project code
- **Type definitions**: Update `index.d.ts` for new APIs
- **Tests**: Add test files to `test/js/specs/`

### Commit Messages

We recommend [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation only changes
- `test:` Adding or modifying tests
- `chore:` Build process or tool changes
- `refactor:` Refactoring
- `perf:` Performance improvements

Examples:
```
feat: add AVIF alpha channel support (#42)
fix: resolve memory leak in batch processing
docs: update README with new API examples
```

---

## Issue Reporting Guidelines

### Bug Reports

When reporting a bug, please include:

- **Environment Information**
   - OS (macOS, Linux, Windows) and version
   - Node.js version
   - lazy-image version

- **Reproduction Steps**
   - Minimal code to reproduce the issue
   - Input image used (if possible)

- **Expected Behavior**
   - What should have happened

- **Actual Behavior**
   - What actually happened (include error messages)

### Feature Requests

When proposing a new feature:

1. **Describe the use case**
   - Explain the problem you want to solve, not the API
   
2. **Check the Feature Acceptance Rules**
   - Verify your proposal meets the rules below

3. **Issue title format**
   - If unclear: `Proposal: <feature name> (use case only)`

---

## Feature Acceptance Rules

> See [docs/ROADMAP.md](docs/ROADMAP.md) for details.

New features must meet **all** of these conditions:

### 1. Directly improves web image optimization

- Contributes to file size, quality, memory, or pipeline performance improvements

### 2. Fits the minimal API philosophy

- Avoid complex abstractions and feature creep
- Maintain simple and predictable APIs

### 3. Does not compromise speed or memory usage

- Must not cause performance degradation

### 4. Has a real-world use case in web delivery

- CDN, upload pipelines, build-time optimization, etc.

### 5. Does not push into general image-editing territory

That territory belongs to general-purpose libraries such as sharp and jimp.

The following features will **NOT** be accepted:

- ❌ Text rendering, canvas primitives
- ❌ Heavy filters (blur, sharpen, artistic effects)
- ❌ GIF/APNG animation or video processing
- ❌ Real-time <10ms image processing at high concurrency

**If any condition is not met, the feature will be rejected.**

---

## Questions?

- Check existing [Issues](https://github.com/albert-einshutoin/lazy-image/issues)
- Create a new Issue if you can't find an answer
- See the [ROADMAP](docs/ROADMAP.md) for future plans

lazy-image succeeds by staying focused.
Everything else belongs in a separate library.

---

We look forward to your contributions! 🎉

---
---

# Contributing to lazy-image (日本語版)

lazy-image へのコントリビューションに興味を持っていただきありがとうございます！
このドキュメントでは、プロジェクトへの参加方法について説明します。

**[English version above](#contributing-to-lazy-image)**

---

## 目次

1. [開発環境のセットアップ](#開発環境のセットアップ)
2. [PRの出し方](#prの出し方)
3. [コーディング規約](#コーディング規約)
4. [Issue報告のガイドライン](#issue報告のガイドライン)
5. [Feature Acceptance Rules（機能受け入れルール）](#feature-acceptance-rules機能受け入れルール)

---

## 開発環境のセットアップ

### 必要なツール

- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.14.0 || >=23.5.0 for development
- **Rust**: >= 1.88
- 開発用のNode.jsの範囲は、`package.json` と、`package-lock.json` に記録された直接のdevDependenciesの `engines.node` の共通範囲。`node scripts/check-dev-instructions.cjs --node-version` で手元のNode.jsをその情報源と照合できる。Rustは最新のstableを推奨。
- 開発者向け文書でツールの版数を書くときは、上の固定行（または `- **<devDependency>**: <ロックされた版>`）だけを使う。Node.js・Rust・npm・devDependencyを含む行、またはそれと空行を挟まずに続くブロック内の別の行にそれ以外の版数を書くと、CIジョブ `dev-instructions-sync` が期待する行を表示して失敗する。
- **Cargo**: Rustに付属
- **npm**: Node.jsに付属

### セットアップ手順

```bash
# リポジトリをクローン
git clone https://github.com/albert-einshutoin/lazy-image.git
cd lazy-image

# 依存関係をインストール
npm install

# ネイティブモジュールをビルド
npm run build

# テストを実行して環境を確認
npm test
```

### テストコマンド

```bash
# 全てのテストを実行
npm test

# JavaScript テストのみ
npm run test:js

# Rust テストのみ
npm run test:rust

# ベンチマークテスト
npm run test:bench

# TypeScript型チェック
npm run test:types
```

---

## PRの出し方

### ブランチ戦略（GitHub Flow）

1. **main ブランチ**: 保護されたデフォルトブランチ兼リリース元（直接pushしない）
2. **feature/\*** ブランチ: 新機能用の短命ブランチ
3. **fix/\*** ブランチ: バグ修正用の短命ブランチ
4. **docs/\*** / **chore/\*** ブランチ: ドキュメント・保守用の短命ブランチ

### PR作成の流れ

```bash
# mainブランチから最新を取得
git checkout main
git pull --ff-only origin main

# 作業ブランチを作成（Issue番号を含める）
git checkout -b feature/123-add-new-feature

# 変更を実装

# テストを実行
npm test

# コミット（Conventional Commitsを推奨）
git commit -m "feat: add new feature (#123)"

# プッシュしてPRを作成
git push origin feature/123-add-new-feature
gh pr create --base main --title "feat: add new feature" --body "Closes #123"
```

### PRのチェックリスト

PRを作成する前に以下を確認してください：

- [ ] テストが全てパスしている
- [ ] 新機能には対応するテストを追加した
- [ ] コーディング規約に従っている
- [ ] 必要に応じてドキュメントを更新した
- [ ] Feature Acceptance Rules を満たしている（新機能の場合）

---

## コーディング規約

### Rust

- **フォーマット**: `cargo fmt` を使用
- **リント**: `cargo clippy` で警告がないこと
- **エラー処理**: `thiserror` を使用した構造化エラー
- **ドキュメント**: 公開APIにはdocコメントを記述

```bash
# フォーマットチェック
cargo fmt --check

# リントチェック
cargo clippy -- -D warnings
```

### JavaScript/TypeScript

- **スタイル**: プロジェクトの既存コードに従う
- **型定義**: 新しいAPIには `index.d.ts` を更新
- **テスト**: `test/js/specs/` にテストファイルを追加

### コミットメッセージ

[Conventional Commits](https://www.conventionalcommits.org/) を推奨します：

- `feat:` 新機能
- `fix:` バグ修正
- `docs:` ドキュメントのみの変更
- `test:` テストの追加・修正
- `chore:` ビルドプロセスやツールの変更
- `refactor:` リファクタリング
- `perf:` パフォーマンス改善

例：
```
feat: add AVIF alpha channel support (#42)
fix: resolve memory leak in batch processing
docs: update README with new API examples
```

---

## Issue報告のガイドライン

### バグ報告

バグを報告する際は、以下の情報を含めてください：

- **環境情報**
   - OS（macOS, Linux, Windows）とバージョン
   - Node.js バージョン
   - lazy-image バージョン

- **再現手順**
   - 問題を再現するための最小限のコード
   - 使用した入力画像（可能であれば）

- **期待される動作**
   - 何が起こるべきだったか

- **実際の動作**
   - 何が起こったか（エラーメッセージを含む）

### 機能リクエスト

新機能を提案する際は：

1. **ユースケースを説明する**
   - APIではなく、解決したい問題を説明してください
   
2. **Feature Acceptance Rules を確認する**
   - 以下のルールを満たしているか確認してください

3. **Issue タイトルの形式**
   - 不明確な場合: `Proposal: <機能名> (use case only)`

---

## Feature Acceptance Rules（機能受け入れルール）

> 詳細は [docs/ROADMAP.md](docs/ROADMAP.md) を参照してください。

新機能は以下の**すべての条件**を満たす必要があります：

### 1. Web画像最適化を直接改善する

- ファイルサイズ、品質、メモリ、パイプラインパフォーマンスの改善に貢献すること

### 2. ミニマルなAPI哲学に適合する

- 複雑な抽象化やフィーチャークリープを避ける
- シンプルで予測可能なAPIを維持

### 3. 速度やメモリ使用量を損なわない

- パフォーマンスの低下を引き起こさない

### 4. Web配信における実際のユースケースがある

- CDN、アップロードパイプライン、ビルド時最適化など

### 5. 汎用の画像編集領域に踏み込まない

その領域は sharp や jimp のような汎用ライブラリが担う。

以下は**受け入れない**機能です：

- ❌ テキスト描画、キャンバスプリミティブ
- ❌ 重いフィルター（ぼかし、シャープ化、アーティスティックエフェクト）
- ❌ GIF/APNGアニメーションや動画処理
- ❌ リアルタイム<10msでの高並行性画像処理

**いずれかの条件を満たさない場合、その機能はリジェクトされます。**

---

## 質問がある場合

- 既存の [Issues](https://github.com/albert-einshutoin/lazy-image/issues) を確認してください
- 見つからない場合は新しいIssueを作成してください
- [ROADMAP](docs/ROADMAP.md) で今後の計画を確認できます

lazy-image は焦点を絞ることで成功しています。
それ以外の機能は別のライブラリに属します。

---

皆様のコントリビューションをお待ちしております！ 🎉
