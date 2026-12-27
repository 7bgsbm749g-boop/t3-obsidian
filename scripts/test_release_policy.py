import unittest
from scripts import release_policy as policy


class VersionPolicyTests(unittest.TestCase):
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
