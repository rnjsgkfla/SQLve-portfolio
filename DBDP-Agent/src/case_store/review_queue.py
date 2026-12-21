"""List DBA-only shadow disagreements or inspect one request in the terminal."""
import argparse
import json
import os
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', default=os.environ.get('REWRITE_BGE_REPORT_DIR'))
    parser.add_argument('--source', choices=('monitoring', 'query_check'))
    parser.add_argument('--show', metavar='REVIEW_ID')
    args = parser.parse_args()
    if not args.directory:
        parser.error('specify --directory or set REWRITE_BGE_REPORT_DIR')
    folder = Path(args.directory)
    if not folder.is_dir():
        parser.error('review directory does not exist')
    shown = False
    for path in sorted(folder.glob('*.json')):
        if args.show and path.stem != args.show:
            continue
        report = json.loads(path.read_text())
        if 'primary_cards' not in report or (args.source and args.source != report['source']):
            continue
        shown = True
        print(path.stem, report['measured_at'], report['source'], report['target'], report['report_id'])
        for title, cards in ((report['primary_model'], report['primary_cards']),
                             (report['shadow_model'], report['candidates'])):
            print(f"  {title}  {len(cards)} cards  ({sum(not c['shared'] for c in cards)} unique)")
        if args.show:
            print("Original SQL\n", report['original_sql'])
            for model, key in (('OpenAI','primary_cards'), ('BGE','candidates')):
                for card in report[key]:
                    print(model, 'shared' if card['shared'] else 'unique', card['technique'],
                          card['verification'], ', '.join(card['evidence_ids']))
                    print(card['candidate_sql'])
    if not shown:
        print('조건에 맞는 비교 요청이 없습니다.')


if __name__ == '__main__':
    main()
