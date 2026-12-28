import unittest
from scripts import release_policy as policy


class VersionPolicyTests(unittest.TestCase):
    def test_only_the_title_of_a_merged_pr_counts_as_a_feature(self):
        def notes(*titles):
            rows = ''.join(f'* {title} by @helper in https://github.com/o/r/pull/{number}\n' for number, title in enumerate(titles, 1))
            return f"## What's Changed\n{rows}\n## New Contributors\n* @helper made their first contribution in https://github.com/o/r/pull/1\n\n**Full Changelog**: https://github.com/o/r/compare/0.1.0...next"
        new = ['feat: a', 'feat(sidebar): start chats by @name in the sidebar', 'feat!: b', 'feat(send)!: c', 'Feat(ui): d']
        self.assertEqual(policy.features(notes('fix: x', *new)), new)
        self.assertEqual(policy.features(notes(*new).replace('\n', '\r\n')), new)
        self.assertEqual(policy.features(notes('fix: feat: x', 'fix(feat): x', 'feature: x', 'features(ui): x', 'feat x', 'perf(ui): x', 'revert feat(ui): x')), [])
        self.assertEqual(policy.features('**Full Changelog**: https://github.com/o/r/compare/0.1.0...next'), [])

    def test_alpha_versions_graduate_to_0_1_0_and_then_increment_semver(self):
        self.assertEqual(policy.bump('0.0.377'), '0.1.0')
        self.assertEqual(policy.bump('0.0.477'), '0.1.0')
        self.assertEqual(policy.bump('0.0.477', 'minor'), '0.1.0')
        self.assertEqual(policy.bump('0.1.0'), '0.1.1')
        self.assertEqual(policy.bump('0.1.9'), '0.1.10')
        self.assertEqual(policy.bump('0.1.9', 'minor'), '0.2.0')
        self.assertLess(policy.version_key('0.0.477'), policy.version_key('0.1.0'))
        self.assertLess(policy.version_key('0.1.0'), policy.version_key('0.1.1'))
        self.assertLess(policy.version_key('0.1.9'), policy.version_key('0.2.0'))
        for target in ['0.0.382-alpha', '0.1.0-beta', 'v0.1.0', '1.0.0', '2.45.81', '0.0.0382', '0.01.0', '0.1.00', '0.0.1', '0.0.376']:
            with self.subTest(target=target), self.assertRaises(ValueError):
                policy.require_target(target)
        with self.assertRaises(ValueError):
            policy.bump('0.1.0', 'major')
