import unittest
from scripts import release_policy as policy


class AlphaPolicyTests(unittest.TestCase):
    def test_versions_stay_in_the_numeric_alpha_sequence(self):
        self.assertEqual(policy.bump('0.0.377'), '0.0.378')
        self.assertEqual(policy.bump('0.0.382'), '0.0.383')
        for target in ['0.0.382-alpha', '0.0.382-beta', 'v0.0.382', '0.1.0', '1.0.0', '2.45.81', '0.0.0382', '0.0.1', '0.0.376']:
            with self.subTest(target=target), self.assertRaises(ValueError):
                policy.require_target(target)
