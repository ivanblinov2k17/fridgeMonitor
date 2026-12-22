import math
import struct
import unittest

from app.services import modbus


def make_registers(statuses, temperature=25.5):
    registers = [0] * modbus.REGISTER_COUNT

    for channel, code in enumerate(statuses, start=1):
        base = (channel - 1) * modbus.REGISTERS_PER_CHANNEL

        registers[base + modbus.OFFSET_STATUS] = code

        high, low = struct.unpack(">HH", struct.pack(">f", temperature))
        registers[base + modbus.OFFSET_FLOAT] = high
        registers[base + modbus.OFFSET_FLOAT + 1] = low

    return registers


class DecodeChannelsTests(unittest.TestCase):

    def test_ok_channel_returns_temperature(self):
        registers = make_registers([0x0000] * modbus.CHANNELS, temperature=-18.25)

        decoded = modbus.decode_channels(registers)

        self.assertEqual(len(decoded), modbus.CHANNELS)
        self.assertEqual(decoded[0], (1, "ok", -18.25))
        self.assertEqual(decoded[7], (8, "ok", -18.25))

    def test_fault_channels_have_no_temperature(self):
        statuses = [
            0x0000,  # ok
            0xF00D,  # open_circuit
            0xF00C,  # short_circuit
            0xF00A,  # too_high
            0xF00B,  # too_low
            0xF006,  # not_ready
            0xF007,  # disabled
            0x1234,  # unknown
        ]

        decoded = modbus.decode_channels(make_registers(statuses))

        self.assertEqual(
            [status for _, status, _ in decoded],
            [
                "ok",
                "open_circuit",
                "short_circuit",
                "too_high",
                "too_low",
                "not_ready",
                "disabled",
                "unknown",
            ],
        )

        for channel, status, temperature in decoded[1:]:
            self.assertIsNone(temperature, f"channel {channel} should have no value")

    def test_nan_from_module_is_passed_through(self):
        registers = make_registers([0x0000] * modbus.CHANNELS)

        high, low = struct.unpack(">HH", struct.pack(">f", float("nan")))
        registers[modbus.OFFSET_FLOAT] = high
        registers[modbus.OFFSET_FLOAT + 1] = low

        decoded = modbus.decode_channels(registers)

        self.assertEqual(decoded[0][1], "ok")
        self.assertTrue(math.isnan(decoded[0][2]))

    def test_status_keys_match_alarm_labels(self):
        from app.services.notifications import KIND_LABELS

        for key in set(modbus.STATUS_KEYS.values()) - {"ok", "not_ready", "disabled"}:
            self.assertIn(key, KIND_LABELS)


class ModbusErrorTests(unittest.TestCase):

    def test_gateway_no_response_exception_codes(self):
        self.assertTrue(modbus.ModbusException(10).no_response)
        self.assertTrue(modbus.ModbusException(11).no_response)
        self.assertFalse(modbus.ModbusException(2).no_response)

    def test_exception_hierarchy(self):
        self.assertTrue(issubclass(modbus.GatewayUnreachable, modbus.ModbusError))
        self.assertTrue(issubclass(modbus.DeviceTimeout, modbus.ModbusError))
        self.assertTrue(issubclass(modbus.ModbusException, modbus.ModbusError))


if __name__ == "__main__":
    unittest.main()
