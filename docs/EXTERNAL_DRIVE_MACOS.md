# Keeping LAMMA on your external hard drive (macOS)

The cloud session that builds LAMMA **cannot see your external drive**. Files only reach it when you copy them there yourself from your Mac. This guide does that safely: it never formats, deletes or overwrites anything on the drive.

## 1. Find the drive

1. Plug the drive in and open **Terminal** (Applications → Utilities).
2. Run:
   ```bash
   ls /Volumes
   ```
   Your drive appears by name, for example `MyDrive`. Below, replace `MyDrive` with your drive's name.
3. Check the drive's format:
   ```bash
   diskutil info /Volumes/MyDrive | grep -i "file system"
   ```
   - **APFS / Mac OS Extended:** best for running the project.
   - **ExFAT:** fine for storing backups; for running the project, copy it to your Mac first.

## 2. Create the LAMMA folder (does nothing if it already exists)

```bash
mkdir -p /Volumes/MyDrive/LAMMA/exports /Volumes/MyDrive/LAMMA/backups
```

## 3. Copy the portable export

1. Download `lamma-portable-export-<date>.zip` from the Claude session (or from GitHub, as below).
2. Copy it into the new folder:
   ```bash
   cp ~/Downloads/lamma-portable-export-*.zip /Volumes/MyDrive/LAMMA/exports/
   ```
3. Unzip it into its own folder:
   ```bash
   cd /Volumes/MyDrive/LAMMA/exports
   unzip -n lamma-portable-export-*.zip -d lamma-portable-export
   ```
4. Verify every file arrived intact. Each line must say `OK`:
   ```bash
   cd lamma-portable-export && shasum -a 256 -c SHA256SUMS
   ```

`unzip -n` never overwrites existing files.

## 4. Run LAMMA from the drive (or from your Mac)

**One-time setup** (requires [Homebrew](https://brew.sh)):

```bash
brew install node@20 postgresql@16
brew services start postgresql@16
createuser -s lamma; psql postgres -c "alter user lamma password 'lamma'"
createdb -O lamma lamma_dev
```

**Get the code with its full history from the bundle:**

```bash
cd /Volumes/MyDrive/LAMMA
git clone exports/lamma-portable-export/lamma-platform.bundle lamma-platform
cd lamma-platform && git checkout develop
```

**Start the API.** In the first terminal:

```bash
cd server && cp .env.example .env && npm ci
npm run db:migrate && npm run db:seed      # or restore a dump: ../scripts/restore-db.sh ../../exports/lamma-portable-export postgres://lamma:lamma@localhost:5432/lamma_dev
npm run dev                                # http://localhost:8787
```

**Start the web app.** In a second terminal, from the project root:

```bash
npm ci && npm run dev:api                  # http://localhost:5173
```

## 5. Back up to the drive regularly

From the project folder, with the database running:

```bash
scripts/backup.sh /Volumes/MyDrive/LAMMA/backups
```

Each run writes a new timestamped folder, with checksums.

To bring the code up to date from GitHub:

```bash
git fetch origin && git pull
```

## 6. Getting the latest code from GitHub instead

```bash
cd /Volumes/MyDrive/LAMMA && git clone https://github.com/tvabaaly-arch/lamma-platform.git
cd lamma-platform && git checkout develop
```

## Safety notes

- Never run `diskutil eraseDisk`, `rm -rf` or formatting tools on the drive for LAMMA. Nothing here requires them.
- Keep at least two copies: the drive **and** GitHub. Ideally add a third, such as a second drive or cloud storage.
- Do not store `.env` files with real production keys on the drive unencrypted. If needed, use an encrypted APFS volume (Disk Utility → New Volume → APFS (Encrypted)).
