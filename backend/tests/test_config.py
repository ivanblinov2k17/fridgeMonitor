import unittest

from app.core.config import Settings


def make_settings(**overrides):
    values = {
        "SMTP_HOST": "",
        "SMTP_USERNAME": "",
        "SMTP_PASSWORD": "",
        "SMTP_TO": "",
        "SMTP_FROM": "",
        "MODBUS_UNITS": "2-16",
        "POLL_INTERVAL_CHOICES": "1,5,10,30",
        "POLL_INTERVAL_SECONDS": 5,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


class SettingsTests(unittest.TestCase):

    def test_modbus_units_ranges_lists_and_reserved_addresses(self):
        settings = make_settings(MODBUS_UNITS="2-4, 7, 1, 248, 20-18, 16")

        self.assertEqual(settings.modbus_units_list, [2, 3, 4, 7, 16])

    def test_modbus_units_empty_when_nothing_valid(self):
        self.assertEqual(make_settings(MODBUS_UNITS="1, 248-250").modbus_units_list, [])

    def test_poll_interval_choices_sorted_unique_positive(self):
        settings = make_settings(POLL_INTERVAL_CHOICES="30, 5, 5, 0, -1, bad, 1")

        self.assertEqual(settings.poll_interval_choices_list, [1, 5, 30])

    def test_poll_interval_choices_fallback_to_current_interval(self):
        settings = make_settings(
            POLL_INTERVAL_CHOICES="bad,0", POLL_INTERVAL_SECONDS=7
        )

        self.assertEqual(settings.poll_interval_choices_list, [7])

    def test_smtp_recipients_split_on_commas_semicolons_and_space(self):
        settings = make_settings(
            SMTP_TO=" first@test, second@test;third@test  fourth@test "
        )

        self.assertEqual(
            settings.smtp_to_list,
            ["first@test", "second@test", "third@test", "fourth@test"],
        )

    def test_smtp_sender_falls_back_to_username(self):
        self.assertEqual(
            make_settings(SMTP_USERNAME="box@test", SMTP_FROM="").smtp_sender,
            "box@test",
        )
        self.assertEqual(
            make_settings(SMTP_USERNAME="box@test", SMTP_FROM=" from@test ").smtp_sender,
            "from@test",
        )

    def test_notifications_disabled_until_all_required_fields_present(self):
        missing = make_settings(SMTP_HOST="smtp.test", SMTP_USERNAME="u@test")

        self.assertEqual(
            missing.smtp_missing_fields, ["SMTP_PASSWORD", "SMTP_TO"]
        )
        self.assertFalse(missing.notifications_enabled)

        complete = make_settings(
            SMTP_HOST="smtp.test",
            SMTP_USERNAME="u@test",
            SMTP_PASSWORD="p",
            SMTP_TO="to@test",
        )

        self.assertEqual(complete.smtp_missing_fields, [])
        self.assertTrue(complete.notifications_enabled)


if __name__ == "__main__":
    unittest.main()
