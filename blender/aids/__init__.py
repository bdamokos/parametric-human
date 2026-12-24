"""Detailed models of a manual wheelchair, a power chair and two scooters."""
from . import power_chair, scooter, wheelchair
from .workshop import Model

MODELS = {
    'wheelchair': wheelchair.build,
    'power_chair': power_chair.build,
    'power_chair_left': lambda model: power_chair.build(model, 'left'),
    'scooter': lambda model: scooter.build(model, scooter.FOUR),
    'scooter_3w': lambda model: scooter.build(model, scooter.THREE),
}


def draw(name):
    model = Model()
    MODELS[name](model)
    return model
