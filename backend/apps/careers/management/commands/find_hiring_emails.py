import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from apps.careers import hiring_inboxes
from apps.careers.role_practice import company_key


class Command(BaseCommand):
    help = "Find public company hiring inboxes for review, or import a reviewed file into blank JobBoards."

    def add_arguments(self, parser):
        parser.add_argument("--only", action="append", default=[], metavar="COMPANY")
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--load", action="store_true", help="Import the reviewed file without fetching pages")
        parser.add_argument("--file", type=Path, default=hiring_inboxes.HIRING_EMAILS_FILE)

    def handle(self, *args, **opts):
        path = opts["file"]
        companies = json.loads(hiring_inboxes.COMPANIES_FILE.read_text(encoding="utf-8"))
        wanted = {company_key(name) for name in opts["only"]}
        if wanted:
            companies = [c for c in companies if company_key(c["company"]) in wanted]
        if opts["load"]:
            if not path.is_file():
                raise CommandError(f"Reviewed file not found: {path}")
            count = hiring_inboxes.load_reviewed_inboxes(path, companies, dry_run=opts["dry_run"])
            action = "Would update" if opts["dry_run"] else "Updated"
            self.stdout.write(f"{action} {count} boards with blank hiring inboxes.")
            return

        self.stdout.write(f"Checking {len(companies)} companies…")
        found = []
        with ThreadPoolExecutor(max_workers=3) as pool:
            for result in pool.map(hiring_inboxes.find_company_inbox, companies):
                if result:
                    found.append(result)
                    self.stdout.write(f'{result["company"]}: {result["address"]} ({result["page"]})')
        if not opts["dry_run"]:
            if wanted and path.is_file():
                previous = json.loads(path.read_text(encoding="utf-8"))
                found.extend(row for row in previous if company_key(row["company"]) not in wanted)
            found.sort(key=lambda row: row["company"].casefold())
            path.write_text(json.dumps(found, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        self.stdout.write(f"{len(found)} hiring inboxes {'found' if opts['dry_run'] else 'in the review file'}.")
